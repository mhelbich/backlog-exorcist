<script setup lang="ts">
import { ACQUISITIONS, formatPriceLike, queuedCollectionNames, regularCents, type Mark, type PendingChange, type StoreReview } from '@backlog-exorcist/core'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import type { VNode } from 'vue'
import { fillPercent, setSegments, type SetSegment } from '~/lib/achievement-sets'
import { kindLabels } from '~/lib/labels'
import { toRow, type Row } from '~/lib/library-row'
import { errorMessage, inDesktopApp, openGameInSteam } from '~/lib/services'
import { ACHIEVEMENT_ITEMS, ACQUISITION_HINTS, ACQUISITION_ICONS, ACQUISITION_LABELS, BUCKET_ITEMS, JUNK_ITEMS, MARK_ITEMS, OBTAINED_ITEMS, STORE_ITEMS } from '~/composables/useLibraryViews'
import { dotClass } from '~/composables/useStatusGroup'
import { useRowWheel, type WheelSegment } from '~/composables/useRowWheel'

const UButton = resolveComponent('UButton')
const UCheckbox = resolveComponent('UCheckbox')
const UBadge = resolveComponent('UBadge')
const UIcon = resolveComponent('UIcon')
const UTooltip = resolveComponent('UTooltip')
const toast = useToast()

const { view, steamId, loading, refreshing, readingSteam, error, load, refresh, sync, setMark } = useLibrary()
onMounted(load)
const { byApp, edits, queue, openOutbox, count: pendingCount } = usePendingChanges()
const { consequence } = useRules()
const views = useLibraryViews()
const { viewId, allViews, bucket, mark, collection, tags, achievements, obtained, store, junk, chips, resetFilters } = views
const statusGroup = useStatusGroup()
const { statuses, usable: usableStatuses } = statusGroup

// ---- rows, views and filters ---------------------------------------------
const allRows = computed<Row[]>(() => (view.value?.entries ?? []).map((e) => toRow(e, byApp.value.get(e.game.appId), usableStatuses.value)))
const rows = computed(() => views.apply(allRows.value))
const viewCounts = computed(() => views.countViews(allRows.value))

const tabs = computed(() => {
  const main = allViews.value.filter((v) => v.main)
  // A view picked from the "Status" or "More" menu shows as an extra tab while it's active.
  const extra = allViews.value.find((v) => v.id === viewId.value && !v.main)
  return [...main, ...(extra ? [extra] : [])].map((v) => ({ label: v.label, value: v.id, badge: { label: String(viewCounts.value.get(v.id) ?? 0), color: 'neutral' as const, variant: 'soft' as const } }))
})
const viewItem = (v: { id: string; label: string; icon: string }): DropdownMenuItem => ({
  label: `${v.label} (${viewCounts.value.get(v.id) ?? 0})`,
  icon: v.icon,
  type: 'checkbox' as const,
  checked: viewId.value === v.id,
  onSelect: () => (viewId.value = v.id),
})
const moreViews = computed<DropdownMenuItem[]>(() => allViews.value.filter((v) => !v.main && v.status === null).map(viewItem))
/** Views per status; without a status group, a pointer to set one up. */
const statusViews = computed<DropdownMenuItem[][]>(() =>
  statuses.value === null
    ? [[{ label: 'Set up play statuses…', icon: 'i-lucide-list-checks', onSelect: () => void navigateTo('/organize') }]]
    : [allViews.value.filter((v) => v.status !== null).map((v) => ({ ...viewItem(v), icon: undefined, slot: undefined, avatar: undefined, chip: { color: statusGroup.colorOf(v.status ?? '') } }))],
)
const activeView = computed({ get: () => viewId.value, set: (id: string | number) => (viewId.value = String(id)) })

const collectionItems = computed(() => {
  const names = new Set(allRows.value.flatMap((r) => r.collections))
  return [
    { label: 'In no collection', value: 'none' },
    ...[...names].sort((a, b) => a.localeCompare(b)).map((name) => ({ label: name, value: `c:${name}` })),
  ]
})
/** Tags of the games in the library, the most common first, with how many games have them. */
const tagItems = computed(() => {
  const counts = new Map<string, number>()
  for (const r of allRows.value) for (const tag of r.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, count]) => ({ label: `${tag} (${count})`, value: tag }))
})

const search = ref('')

// ---- selection -----------------------------------------------------------
// Row selection is keyed by row index, so it must be cleared whenever the rows change.
// Explicit type: inferring it from the template is circular (the template reads selectedIds).
interface TableRowHandle {
  id: string
  original: Row
}
interface TableHandle {
  tableApi?: {
    getSelectedRowModel(): { rows: TableRowHandle[] }
    /** Visible rows in display order (filtered and sorted). */
    getRowModel(): { rows: TableRowHandle[] }
  }
}
const table = useTemplateRef<TableHandle>('table')
const rowSelection = ref<Record<string, boolean>>({})
watch([viewId, bucket, mark, collection, tags, achievements, search], () => (rowSelection.value = {}))
const selectedIds = computed<number[]>(() => {
  void rowSelection.value // re-evaluate when the selection changes
  return table.value?.tableApi?.getSelectedRowModel().rows.map((r) => r.original.appId) ?? []
})
/** Rows the table shows after its own search filter, which `rows` doesn't include. */
const shownRows = computed<Row[]>(() => {
  void search.value // re-evaluate when the search or the rows change
  return table.value?.tableApi?.getRowModel().rows.map((r) => r.original) ?? rows.value
})
const shownHours = computed(() => Math.round(shownRows.value.reduce((sum, r) => sum + r.playtimeMinutes, 0) / 60))

/** Last row clicked without Shift: the start of a Shift+click range. */
let anchorId: string | null = null

/** A click anywhere on a row toggles it; Shift+click selects the range from the last clicked row. */
function onRowClick(e: Event, row: TableRowHandle) {
  const visible = table.value?.tableApi?.getRowModel().rows ?? []
  if (e instanceof MouseEvent && e.shiftKey && anchorId !== null) {
    const from = visible.findIndex((r) => r.id === anchorId)
    const to = visible.findIndex((r) => r.id === row.id)
    if (from >= 0 && to >= 0) {
      const next = { ...rowSelection.value }
      for (const r of visible.slice(Math.min(from, to), Math.max(from, to) + 1)) next[r.id] = true
      rowSelection.value = next
      window.getSelection()?.removeAllRanges()
      return
    }
  }
  // Drop deselected rows instead of storing false: TanStack counts the keys to decide
  // whether some rows are selected, so a stale false would leave the header checkbox at "-".
  rowSelection.value = rowSelection.value[row.id] === true
    ? Object.fromEntries(Object.entries(rowSelection.value).filter(([id]) => id !== row.id))
    : { ...rowSelection.value, [row.id]: true }
  anchorId = row.id
}

async function openGame(row: Row) {
  try {
    await openGameInSteam(row.appId)
  } catch (e) {
    toast.add({ title: `Could not open ${row.name} in Steam`, description: errorMessage(e), color: 'error' })
  }
}

/** Sync: the Web API always, the Steam client when it runs in debug mode; says what was skipped. */
const SKIPPED: Partial<Record<string, string>> = {
  unavailable: "Steam isn't running in debug mode, so hidden status and collections weren't read.",
  loading: 'Steam is still loading your collections. Sync again in a moment to read them.',
  'api-changed': "The Steam client changed in a way this app doesn't know, so it wasn't read.",
}
async function syncNow() {
  const outcome = await sync()
  if (outcome === null || (outcome.steam === 'ready' && !outcome.steamRead)) return
  if (outcome.steamRead) {
    toast.add({ title: 'Synced', description: 'Owned games, hidden status and collections are up to date.', color: 'success' })
    return
  }
  toast.add({
    title: 'Owned games synced',
    description: SKIPPED[outcome.steam],
    icon: 'i-lucide-info',
    actions: [{ label: 'Open Steam', color: 'neutral', variant: 'outline', onClick: openOutbox }],
  })
}
const syncing = computed(() => refreshing.value || readingSteam.value)

// ---- actions: marks and Steam edits (queued, applied in the Steam outbox) ----
/** Collections games can be added to, as the queued collection edits will leave them. */
const writableCollections = computed(() =>
  queuedCollectionNames(
    (view.value?.collections ?? []).filter((c) => c.writable),
    edits.value,
  ).sort((a, b) => a.localeCompare(b)),
)
const selectedRows = computed(() => rows.value.filter((r) => selectedIds.value.includes(r.appId)))

/**
 * Who an action applies to: the selection (cleared afterwards) or a single row from its menu
 * (the selection is left alone).
 */
interface Target {
  rows: readonly Row[]
  fromSelection: boolean
}

async function queueFor(target: Target, label: string, change: (appId: number) => PendingChange) {
  const ids = target.rows.map((r) => r.appId)
  if (ids.length === 0) return
  if (!(await queue(ids.map(change)))) return
  if (target.fromSelection) rowSelection.value = {}
  const subject = ids.length === 1 ? (target.rows[0]?.name ?? '1 game') : `${ids.length} games`
  toast.add({
    title: `${label}: ${subject}`,
    description: 'Queued. Nothing changes in Steam until you apply it in the Steam outbox.',
    actions: [{ label: 'Review', color: 'neutral', variant: 'outline', onClick: openOutbox }],
  })
}
const addTo = (target: Target, name: string) =>
  queueFor(target, `Add to "${name}"`, (appId) => ({ kind: 'collection', appId, collection: name, member: true }))

async function markFor(target: Target, value: Mark | null) {
  const ids = target.rows.map((r) => r.appId)
  if (ids.length === 0) return
  if (target.fromSelection) rowSelection.value = {}
  await setMark(ids, value)
}
const markSelected = (value: Mark | null) => markFor({ rows: selectedRows.value, fromSelection: true }, value)

const markStyle: Record<Mark, { label: string; icon: string; color: 'success' | 'error'; bar: string }> = {
  keep: { label: 'Keep', icon: 'i-lucide-heart', color: 'success', bar: 'bg-success' },
  junk: { label: 'Junk', icon: 'i-lucide-ghost', color: 'error', bar: 'bg-error' },
}
const MARKS: Mark[] = ['keep', 'junk']

// ---- play status (ADR 0017) ------------------------------------------------
/** Names of the status collections: shown as the status, not among the collections. */
const statusNames = computed(() => new Set(usableStatuses.value.map((s) => s.name)))

async function statusFor(target: Target, key: string | null) {
  const ids = target.rows.map((r) => r.appId)
  if (ids.length === 0 || !(await statusGroup.setStatus(ids, key))) return
  if (target.fromSelection) rowSelection.value = {}
  const subject = ids.length === 1 ? (target.rows[0]?.name ?? '1 game') : `${ids.length} games`
  toast.add({
    title: `${key === null ? 'No status' : statusGroup.nameOf(key)}: ${subject}`,
    description: 'Queued. Steam gets it when you apply the pending changes.',
    actions: [{ label: 'Review', color: 'neutral', variant: 'outline', onClick: openOutbox }],
  })
}

/** Set a status for these games; without a status group, a pointer to set one up. */
function statusItems(target: Target): DropdownMenuItem[][] {
  if (statuses.value === null) return [[{ label: 'Set up play statuses…', icon: 'i-lucide-list-checks', onSelect: () => void navigateTo('/organize') }]]
  return [
    usableStatuses.value.map((s) => {
      const { checked, label } = checkState(target.rows, s.name, (r) => r.statuses.includes(s.key))
      return { label, type: 'checkbox' as const, checked, chip: { color: statusGroup.colorOf(s.key) }, onSelect: () => statusFor(target, s.key) }
    }),
    [{ label: 'No status', icon: 'i-lucide-circle-off', disabled: target.rows.every((r) => r.statuses.length === 0), onSelect: () => statusFor(target, null) }],
  ]
}
const statusMenu = computed(() => statusItems({ rows: selectedRows.value, fromSelection: true }))

/** Whether the game is (or, with queued changes, will be) hidden / in the collection. */
const willBeHidden = (row: Row) => row.pendingHidden ?? row.hidden
const willBeIn = (row: Row, name: string) =>
  !row.pendingRemove.includes(name) && (row.collections.includes(name) || row.pendingAdd.includes(name))

/**
 * Checked when all games match. Menu checkboxes have no partial state, so a mixed selection
 * says how many match in the label instead.
 */
function checkState(target: readonly Row[], label: string, test: (row: Row) => boolean) {
  const count = target.filter(test).length
  const all = count === target.length && count > 0
  return { checked: all, label: count > 0 && !all ? `${label} (${count} of ${target.length})` : label }
}

function steamItems(target: Target): DropdownMenuItem[][] {
  const hidden = checkState(target.rows, 'Hidden in Steam', willBeHidden)
  return [
    [
      { label: hidden.label, type: 'checkbox', checked: hidden.checked, onSelect: () => toggleHidden(target, hidden.checked) },
      { label: 'Collections', icon: 'i-lucide-folder', children: steamCollectionItems(target) },
    ],
  ]
}

const toggleHidden = (target: Target, hidden: boolean) =>
  hidden
    ? queueFor(target, 'Unhide in Steam', (appId) => ({ kind: 'hidden', appId, hidden: false }))
    : queueFor(target, 'Hide in Steam', (appId) => ({ kind: 'hidden', appId, hidden: true }))

/** The collections the games are or will be in, as checkboxes, plus New collection. */
function steamCollectionItems(target: Target): DropdownMenuItem[][] {
  // Collections the app can change, plus new ones that are only queued so far; status collections go through the status.
  const names = [...new Set([...writableCollections.value, ...target.rows.flatMap((r) => r.pendingAdd)])]
    .filter((name) => !statusNames.value.has(name))
    .sort((a, b) => a.localeCompare(b))
  const items = names.map((name): DropdownMenuItem => {
    const { checked, label } = checkState(target.rows, name, (r) => willBeIn(r, name))
    // Clicking a full check takes the games out; anything else puts all of them in.
    return {
      label,
      type: 'checkbox',
      checked,
      onSelect: () =>
        checked
          ? queueFor(target, `Remove from "${name}"`, (appId) => ({ kind: 'collection', appId, collection: name, member: false }))
          : addTo(target, name),
    }
  })
  // An empty group still renders as a gap, so it's left out when Steam has no collections (or wasn't read).
  return [items, [{ label: 'New collection…', icon: 'i-lucide-plus', onSelect: () => { openNewCollection(target) } }]].filter((group) => group.length > 0)
}

const steamMenu = computed(() => steamItems({ rows: selectedRows.value, fromSelection: true }))

/** Everything for one game, opened by right-clicking its row. */
function rowItems(row: Row): DropdownMenuItem[][] {
  const target: Target = { rows: [row], fromSelection: false }
  return [
    [
      { label: 'Details…', icon: 'i-lucide-panel-right-open', onSelect: () => openDetail(row) },
      ...(row.achievements === null ? [] : [{ label: 'Achievements…', icon: 'i-lucide-medal', onSelect: () => openDetail(row, 'achievements') }]),
      { label: 'Open in Steam', icon: 'i-lucide-external-link', onSelect: () => openGame(row) },
    ],
    [
      {
        label: 'Mark as',
        icon: 'i-lucide-tag',
        children: [
          MARKS.map((m) => ({
            label: markStyle[m].label,
            icon: markStyle[m].icon,
            color: markStyle[m].color,
            type: 'checkbox' as const,
            checked: row.mark === m,
            onSelect: () => markFor(target, m),
          })),
          [{ label: 'Clear mark', icon: 'i-lucide-eraser', disabled: row.mark === null, onSelect: () => markFor(target, null) }],
        ],
      },
      { label: 'Status', icon: 'i-lucide-list-checks', children: statusItems(target) },
    ],
    ...steamItems(target),
  ]
}

const contextItems = ref<DropdownMenuItem[][]>([])
/** Set when the wheel opens the menu with its own items, so the row's handler keeps them. */
let keepContextItems = false
function onRowContextmenu(_e: Event, row: TableRowHandle) {
  if (keepContextItems) keepContextItems = false
  else contextItems.value = rowItems(row.original)
}

// ---- row wheel: press on a row and drag (or hold) ---------------------------
/** The context menu, opened at this point with other items: the trigger takes its position from the event. */
const menuTrigger = useTemplateRef<HTMLElement>('menuTrigger')
function openMenuAt(point: { x: number; y: number }, items: DropdownMenuItem[][]) {
  const row = document.elementFromPoint(point.x, point.y)?.closest('tbody tr')
  const el = row && menuTrigger.value?.contains(row) ? row : menuTrigger.value
  if (!el) return
  contextItems.value = items
  keepContextItems = row === el
  el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, button: 2 }))
}

/**
 * Fixed directions, so they turn into muscle memory: Junk left and Keep right (as in triage),
 * Collections on top, the statuses across the bottom. Choosing what the games already have removes it.
 * A row in the selection stands for the whole selection.
 */
function wheelMenu(row: Row): { subject: string; segments: WheelSegment[] } {
  const target: Target = selectedRows.value.some((r) => r.appId === row.appId)
    ? { rows: selectedRows.value, fromSelection: true }
    : { rows: [row], fromSelection: false }
  const all = (test: (r: Row) => boolean) => target.rows.every(test)
  const mark = (m: Mark, from: number, to: number): WheelSegment => {
    const current = all((r) => r.mark === m)
    return { id: m, label: markStyle[m].label, icon: markStyle[m].icon, color: markStyle[m].color, from, to, current, run: () => void markFor(target, current ? null : m) }
  }
  const STATUS_FROM = 35
  const STATUS_TO = 145
  const list = statuses.value === null ? [] : usableStatuses.value
  const step = (STATUS_TO - STATUS_FROM) / Math.max(list.length, 1)
  const statusSegments: WheelSegment[] =
    list.length === 0
      ? [{ id: 'status', label: 'No play statuses', icon: 'i-lucide-list-checks', color: 'neutral', from: STATUS_FROM, to: STATUS_TO, disabled: true }]
      : list.map((s, i) => {
          const current = all((r) => r.statuses.includes(s.key))
          return {
            id: `status:${s.key}`,
            label: s.name,
            color: statusGroup.colorOf(s.key),
            from: STATUS_FROM + i * step,
            to: STATUS_FROM + (i + 1) * step,
            current,
            run: () => void statusFor(target, current ? null : s.key),
          }
        })
  return {
    subject: target.rows.length === 1 ? row.name : `${target.rows.length} games`,
    segments: [
      { id: 'collections', label: 'Collections…', icon: 'i-lucide-folder', color: 'neutral', from: -125, to: -55, run: (p) => openMenuAt(p, steamCollectionItems(target)) },
      mark('keep', -55, STATUS_FROM),
      ...statusSegments,
      mark('junk', STATUS_TO, 235),
    ],
  }
}
const { wheel, onHover: onRowHover, onPointerdown: onWheelPointerdown } = useRowWheel(wheelMenu)

/** One game's details, opened from its cover, name, menu or Achievements cell. */
const detail = reactive({ open: false, appId: null as number | null, tab: 'overview' as 'overview' | 'achievements' })
function openDetail(row: Row, tab: 'overview' | 'achievements' = 'overview') {
  Object.assign(detail, { open: true, appId: row.appId, tab })
}
const rowById = (appId: number) => allRows.value.find((r) => r.appId === appId)

// ---- card triage: the details panel, one game after another ---------------
const triage = useTriage(rowById)
/** The shown games without a mark, most likely junk first; fixed when triage starts. */
const triageCandidates = computed(() => shownRows.value.filter((r) => r.mark === null))
function startTriage() {
  triage.start([...triageCandidates.value].sort((a, b) => (b.junk?.score ?? -1) - (a.junk?.score ?? -1)).map((r) => r.appId))
}
// Each game starts on its overview.
watch(triage.current, () => (detail.tab = 'overview'))

// A game picked in the search (Ctrl+K) opens here once its row exists.
const gameRequest = useGameRequest()
watch(
  [gameRequest.requested, allRows],
  ([appId]) => {
    if (appId === null) return
    const row = rowById(appId)
    if (!row) return
    gameRequest.clear()
    if (triage.state.value !== 'running') openDetail(row)
  },
  { immediate: true },
)

/** The panel shows triage's game while it runs, its summary when it ended, else the opened game. */
const panelAppId = computed(() => (triage.state.value === 'off' ? detail.appId : triage.current.value))
const panelOpen = computed({
  get: () => triage.state.value !== 'off' || detail.open,
  set: (value: boolean) => {
    if (value) return
    // Closing during triage ends it first, so the summary shows; closing that leaves triage.
    if (triage.state.value === 'running') triage.end()
    else if (triage.state.value === 'summary') triage.close()
    else detail.open = false
  },
})
const detailRow = computed(() => (panelAppId.value === null ? null : (rowById(panelAppId.value) ?? null)))
const detailEntry = computed(() => view.value?.entries.find((e) => e.game.appId === panelAppId.value) ?? null)
const detailSteamMenu = computed(() => (detailRow.value ? steamItems({ rows: [detailRow.value], fromSelection: false }) : []))
const detailStatusMenu = computed(() => (detailRow.value ? statusItems({ rows: [detailRow.value], fromSelection: false }) : []))
/** In triage, the panel's Keep and Junk count as the decision and move on. */
function detailMark(value: Mark | null) {
  if (triage.state.value === 'running') triage.decide(value)
  else if (detailRow.value) void markFor({ rows: [detailRow.value], fromSelection: false }, value)
}
const detailOpenInSteam = () => detailRow.value && openGame(detailRow.value)

const newCollection = reactive({ open: false, name: '', target: { rows: [], fromSelection: false } as Target })
function openNewCollection(target: Target) {
  Object.assign(newCollection, { open: true, name: '', target })
}
async function addToNewCollection() {
  const name = newCollection.name.trim()
  if (name === '') return
  newCollection.open = false
  await addTo(newCollection.target, name)
}

// ---- cells -----------------------------------------------------------------
const hours = (minutes: number) => (minutes === 0 ? '—' : `${(minutes / 60).toFixed(1)} h`)
const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const compactNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const tip = (text: string, child: VNode) => h(UTooltip, { text }, () => child)

/** The mark as a colored stripe next to the checkbox; the color says which one. */
function selectCell(row: { original: Row; getIsSelected(): boolean; toggleSelected(value: boolean): void }) {
  const m = row.original.mark
  const stripe = h('span', { class: `h-9 w-1 shrink-0 rounded-full ${m ? markStyle[m].bar : 'bg-transparent'}` })
  return h('div', { class: 'flex items-center gap-2.5' }, [
    m ? tip(markStyle[m].label, stripe) : stripe,
    h(UCheckbox, {
      modelValue: row.getIsSelected(),
      'onUpdate:modelValue': (value: boolean | 'indeterminate') => { row.toggleSelected(value === true) },
      'aria-label': 'Select game',
    }),
  ])
}

/** Small icons after the name for what's unusual: kind, Family Sharing, hidden, not listed, a queued hide. */
function statusIcons(row: Row): VNode[] {
  const icons: VNode[] = []
  const icon = (name: string, text: string, tone = 'text-muted') => tip(text, h(UIcon, { name, class: `size-3.5 shrink-0 ${tone}` }))
  if (row.kind !== null && row.kind !== 'game') icons.push(h(UBadge, { color: 'neutral', variant: 'outline', size: 'xs' }, () => kindLabels[row.kind ?? 'other']))
  if (row.shared) icons.push(icon('i-lucide-users', 'Family shared'))
  if (row.delisted && row.triage) icons.push(icon('i-lucide-store', 'No longer in the Steam store: delisted, or only sold in a bundle', 'text-warning'))
  if (row.hidden) icons.push(icon('i-lucide-eye-off', 'Hidden in Steam'))
  if (!row.inLibrary) icons.push(icon('i-lucide-circle-off', 'Not in the Steam library', 'text-warning'))
  if (row.pendingHidden !== null) icons.push(icon('i-lucide-clock', row.pendingHidden ? 'Will be hidden' : 'Will be unhidden', 'text-primary'))
  return icons
}

/** Opens the game's details from its cover or name; a click anywhere else in the row selects it. */
function detailClick(row: Row) {
  return (e: MouseEvent) => {
    e.stopPropagation()
    openDetail(row)
  }
}

function nameCell(row: Row) {
  const { name, tags } = row
  // overflow-hidden: the status icons don't shrink, so in a narrow cell they'd spill into the next column.
  return h('div', { class: 'min-w-0 overflow-hidden' }, [
    h('div', { class: 'flex min-w-0 items-center gap-1.5' }, [
      tip(
        name,
        h('button', { type: 'button', class: 'truncate text-left font-medium text-highlighted hover:underline focus-visible:underline focus:outline-none', onClick: detailClick(row) }, name),
      ),
      ...statusIcons(row),
    ]),
    tags.length > 0
      ? h(UTooltip, { text: tags.join(', '), delayDuration: 500, content: { align: 'start' } }, () =>
          h('div', { class: 'truncate text-xs text-muted' }, tags.slice(0, 4).join(' · ')),
        )
      : null,
  ])
}

/**
 * Steam reviews, colored like Steam's wording (Mostly Positive and up, Mixed, Mostly Negative and
 * down; muted with too few to score), with the Metacritic score next to it where Steam has one.
 */
function scoreCell(review: StoreReview | null, metacritic: number | null) {
  const parts: VNode[] = []
  if (review !== null) {
    const color = review.score === 0 ? 'text-muted' : review.score >= 6 ? 'text-success' : review.score === 5 ? 'text-warning' : 'text-error'
    parts.push(
      tip(
        `${review.label || 'Too few reviews to score'}: ${review.count.toLocaleString()} reviews`,
        h('span', { class: 'tabular-nums' }, [
          h('span', { class: `font-medium ${color}` }, `${review.percent}%`),
          h('span', { class: 'ms-1 text-xs text-muted' }, compactNumber.format(review.count)),
        ]),
      ),
    )
  }
  if (metacritic !== null) {
    const color = metacritic >= 75 ? 'text-success' : metacritic >= 50 ? 'text-warning' : 'text-error'
    parts.push(
      tip(
        `Metacritic critic score: ${metacritic} of 100`,
        h('span', { class: 'text-xs tabular-nums text-muted' }, ['MC ', h('span', { class: `font-medium ${color}` }, String(metacritic))]),
      ),
    )
  }
  return parts.length === 0 ? h('span', { class: 'text-muted' }, '—') : h('div', { class: 'flex items-baseline gap-2' }, parts)
}

/** The play status with its color; a warning when Steam has the game in more than one status collection. */
function statusCell(row: Row) {
  if (row.statuses.length === 0) return h('span', { class: 'text-muted' }, '—')
  if (row.statuses.length > 1) {
    const names = row.statuses.map((k) => statusGroup.nameOf(k)).join(', ')
    return tip(
      `In ${names}. Setting a status fixes it.`,
      h(UBadge, { color: 'warning', variant: 'subtle', icon: 'i-lucide-triangle-alert' }, () => `${row.statuses.length} statuses`),
    )
  }
  const key = row.statuses[0] ?? ''
  return h('span', { class: 'flex min-w-0 items-center gap-2' }, [
    h('span', { class: `size-2 shrink-0 rounded-full ${dotClass(statusGroup.colorOf(key))}` }),
    h('span', { class: 'truncate' }, statusGroup.nameOf(key)),
  ])
}

/** Collections as quiet chips, with queued additions (+) and removals (struck through). */
function collectionChips(row: Row) {
  const all = [
    ...row.collections.map((name) => ({ name, state: row.pendingRemove.includes(name) ? 'remove' : 'in' })),
    ...row.pendingAdd.filter((name) => !row.collections.includes(name)).map((name) => ({ name, state: 'add' })),
  ].filter((c) => !statusNames.value.has(c.name))
  const visible = all.slice(0, 2)
  const more = all.slice(2)
  const chip = ({ name, state }: { name: string; state: string }) =>
    h(
      UBadge,
      {
        color: state === 'add' ? 'primary' : 'neutral',
        variant: 'outline',
        size: 'sm',
        icon: state === 'add' ? 'i-lucide-plus' : undefined,
        class: `max-w-full ${state === 'remove' ? 'line-through' : ''}`,
      },
      () => name,
    )
  return h('div', { class: 'flex flex-wrap gap-1' }, [
    ...visible.map(chip),
    ...(more.length > 0
      ? [tip(more.map((c) => c.name).join(', '), h(UBadge, { color: 'neutral', variant: 'soft', size: 'sm' }, () => `+${more.length}`))]
      : []),
  ])
}

/** A bar split into one segment per counted set, each as wide as its share of the achievements. */
function segmentedBar(segments: readonly SetSegment[], size: string) {
  return h(
    'span',
    { class: `flex shrink-0 gap-px ${size}` },
    segments.map((s) =>
      h('span', { class: 'h-full overflow-hidden rounded-full bg-elevated', style: { flex: `${Math.max(s.total, 1)} 1 0` } }, [
        h('span', { class: `block h-full ${s.color}`, style: { width: `${fillPercent(s)}%` } }),
      ]),
    ),
  )
}

/**
 * Unlocked of total in fixed slots, so the slashes line up from row to row, then the bar (one
 * segment per counted set) and one icon slot: a medal at 100%, people when some of what's left may
 * need other players. The whole cell is a button that opens the details.
 */
function achievementCell(row: Row) {
  const a = row.achievements
  if (a === null) return h('span', { class: 'text-muted' }, '—')
  const open = (e: MouseEvent) => {
    // Don't also select the row.
    e.stopPropagation()
    openDetail(row, 'achievements')
  }
  const button = (children: VNode[]) =>
    h(UButton, { color: 'neutral', variant: 'ghost', size: 'sm', class: '-mx-2.5 gap-2 tabular-nums', 'aria-label': `Achievements of ${row.name}`, onClick: open }, () => children)
  if (a.private) return button([h(UIcon, { name: 'i-lucide-eye-off', class: 'size-4 text-muted' }), h('span', { class: 'text-muted' }, 'private')])
  const unknown = a.unlocked === null
  const tone = a.perfect ? 'font-medium text-success' : unknown || a.unlocked === 0 ? 'text-muted' : 'text-highlighted'
  const icon = a.perfect
    ? h(UIcon, { name: 'i-lucide-medal', class: 'size-4 text-success' })
    : a.multiplayerLeft > 0
      ? h(UIcon, { name: 'i-lucide-users', class: 'size-4 text-warning' })
      : null
  return button([
    h('span', { class: `flex ${tone}` }, [
      h('span', { class: 'w-8 text-right' }, unknown ? '?' : String(a.unlocked)),
      h('span', { class: 'px-0.5 text-muted' }, '/'),
      h('span', { class: 'w-8 text-left' }, String(a.total)),
    ]),
    segmentedBar(setSegments(a), 'h-1.5 w-10'),
    h('span', { class: 'flex w-4 shrink-0 justify-center' }, icon ? [icon] : []),
  ])
}

// ---- columns ---------------------------------------------------------------
interface SortableColumn {
  getIsSorted(): false | 'asc' | 'desc'
  toggleSorting(desc?: boolean): void
}
function sortButton(column: SortableColumn, label: string) {
  const sorted = column.getIsSorted()
  return h(UButton, {
    color: 'neutral',
    variant: 'ghost',
    label,
    class: '-mx-2.5',
    trailingIcon: sorted === 'asc' ? 'i-lucide-arrow-up' : sorted === 'desc' ? 'i-lucide-arrow-down' : 'i-lucide-arrow-up-down',
    onClick: () => { column.toggleSorting(sorted === 'asc') },
  })
}

/** Today's price; a running discount shows as a percentage with the regular price in the tooltip. */
function priceCell({ price, delisted, regionBlocked }: Row): VNode {
  if (price === null) {
    if (regionBlocked) return tip('Steam doesn’t sell it in your country, but it does elsewhere', h('span', { class: 'text-muted' }, 'Not sold here'))
    return h('span', { class: 'text-muted' }, delisted ? 'Delisted' : '—')
  }
  const amount = h('span', { class: 'tabular-nums' }, price.formatted)
  if (price.discountPct === 0) return amount
  return h(UTooltip, { text: `Regular price ${price.formattedOriginal ?? ''}, ${price.discountPct}% off right now` }, () =>
    h('span', { class: 'flex items-center gap-1.5' }, [amount, h('span', { class: 'text-xs text-success tabular-nums' }, `−${price.discountPct}%`)]),
  )
}

/**
 * What the shown games would cost in the store today at regular prices: the ones bought (or not
 * checked yet), so giveaways, free games and Family Sharing don't count. For the regret.
 */
const backlogValue = computed(() => {
  const priced = shownRows.value.filter((r) => r.price !== null && (r.acquisition === 'paid' || r.acquisition === null))
  const first = priced[0]?.price
  if (!first) return null
  const cents = priced.reduce((sum, r) => sum + (r.price ? regularCents(r.price) : 0), 0)
  const text = formatPriceLike(first.formattedOriginal ?? first.formatted, cents)
  return text === null ? null : { text, games: priced.length }
})

/**
 * Fixed column widths: the table is virtualized, and with automatic layout the columns would be
 * sized by whichever rows happen to be rendered, so they would jump while scrolling. Name takes the rest,
 * but never less than NAME_MIN: a narrow window scrolls sideways instead of squeezing it (in rem).
 */
const COLUMN_REM: Record<string, number> = { select: 4, cover: 8, score: 9, status: 9, collections: 12, achievements: 11, obtained: 7, price: 7, playtimeMinutes: 7, lastPlayedAt: 9 }
const NAME_MIN = 16
const width = (id: string) => ({ style: { th: { width: `${COLUMN_REM[id] ?? 8}rem` } } })

const columns: TableColumn<Row>[] = [
  {
    id: 'select',
    meta: width('select'),
    enableHiding: false,
    header: ({ table: t }) =>
      h('div', { class: 'flex items-center gap-2.5' }, [
        h('span', { class: 'w-1' }),
        h(UCheckbox, {
          modelValue: t.getIsSomeRowsSelected() ? 'indeterminate' : t.getIsAllRowsSelected(),
          'onUpdate:modelValue': (value: boolean | 'indeterminate') => { t.toggleAllRowsSelected(value === true) },
          'aria-label': 'Select all',
        }),
      ]),
    cell: ({ row }) => selectCell(row),
  },
  {
    id: 'cover',
    meta: width('cover'),
    header: '',
    cell: ({ row }) =>
      h('button', { type: 'button', class: 'block rounded transition hover:opacity-80 focus-visible:ring-2 focus-visible:ring-primary focus:outline-none', 'aria-label': `Details of ${row.original.name}`, onClick: detailClick(row.original) }, [
        h('img', {
          src: row.original.headerUrl,
          alt: '',
          loading: 'lazy',
          class: 'h-[45px] w-24 rounded object-cover bg-elevated',
          onError: (event: Event) => { (event.target as HTMLImageElement).style.visibility = 'hidden' },
        }),
      ]),
  },
  {
    accessorKey: 'name',
    enableHiding: false,
    header: ({ column }) => sortButton(column, 'Name'),
    cell: ({ row }) => nameCell(row.original),
  },
  {
    id: 'score',
    meta: width('score'),
    accessorFn: (row) => row.review?.percent,
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Score'),
    cell: ({ row }) => scoreCell(row.original.review, row.original.metacritic),
  },
  {
    id: 'status',
    meta: width('status'),
    // In group order; games without a status last.
    accessorFn: (row) => {
      const first = row.statuses[0]
      return first === undefined ? undefined : usableStatuses.value.findIndex((s) => s.key === first)
    },
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Status'),
    cell: ({ row }) => statusCell(row.original),
  },
  {
    id: 'collections',
    meta: width('collections'),
    header: 'Collections',
    cell: ({ row }) => collectionChips(row.original),
  },
  {
    id: 'achievements',
    meta: width('achievements'),
    // 100% sorts above 99%, unknown progress and games without achievements last.
    accessorFn: (row) => row.achievements?.percent ?? undefined,
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Achievements'),
    cell: ({ row }) => achievementCell(row.original),
  },
  {
    id: 'obtained',
    meta: width('obtained'),
    accessorFn: (row) => (row.acquisition === null ? undefined : ACQUISITIONS.indexOf(row.acquisition)),
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Obtained'),
    cell: ({ row }) => {
      const a = row.original.acquisition
      if (a === null) return h('span', { class: 'text-muted' }, '—')
      // An icon saves the width of the words; the tooltip says what it means. Claimed for free stands out: it's a junk signal.
      return h(UTooltip, { text: `${ACQUISITION_LABELS[a]}: ${ACQUISITION_HINTS[a]}` }, () =>
        h(UIcon, { name: ACQUISITION_ICONS[a], 'aria-label': ACQUISITION_LABELS[a], class: `size-4 ${a === 'claimed' ? 'text-warning' : 'text-muted'}` }),
      )
    },
  },
  {
    id: 'price',
    meta: width('price'),
    accessorFn: (row) => row.price?.finalCents,
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Price'),
    cell: ({ row }) => priceCell(row.original),
  },
  {
    accessorKey: 'playtimeMinutes',
    meta: width('playtimeMinutes'),
    header: ({ column }) => sortButton(column, 'Playtime'),
    cell: ({ row }) => h('span', { class: 'tabular-nums' }, hours(row.original.playtimeMinutes)),
  },
  {
    accessorKey: 'lastPlayedAt',
    meta: width('lastPlayedAt'),
    header: ({ column }) => sortButton(column, 'Last played'),
    sortUndefined: 'last',
    cell: ({ row }) => {
      const at = row.original.lastPlayedAt
      return h('span', { class: at === null ? 'text-muted' : 'tabular-nums' }, at === null ? 'never' : dateFormat.format(at))
    },
  },
  // Never shown (there are columns enough): only for sorting by junk likelihood, from the toolbar.
  {
    id: 'junk',
    accessorFn: (row) => row.junk?.score,
    sortUndefined: 'last',
    enableHiding: false,
  },
]
const DEFAULT_SORTING = [{ id: 'playtimeMinutes', desc: true }]
const sorting = ref(DEFAULT_SORTING)
/** Most likely junk first; a click on a column header sorts by that column instead. */
const sortedByJunk = computed(() => sorting.value[0]?.id === 'junk')
function toggleJunkSort() {
  sorting.value = sortedByJunk.value ? DEFAULT_SORTING : [{ id: 'junk', desc: true }]
}

/** Which optional columns are shown; kept in localStorage. */
const COLUMN_LABELS: Record<string, string> = {
  cover: 'Cover',
  score: 'Score',
  status: 'Status',
  collections: 'Collections',
  achievements: 'Achievements',
  obtained: 'Obtained',
  price: 'Price',
  playtimeMinutes: 'Playtime',
  lastPlayedAt: 'Last played',
}
const COLUMNS_KEY = 'bx.library.columns.v1'
function storedColumns(): Record<string, boolean> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? '{}')
    return typeof parsed === 'object' && parsed !== null ? Object.fromEntries(Object.entries(parsed).filter(([k, v]) => k in COLUMN_LABELS && typeof v === 'boolean')) : {}
  } catch {
    return {}
  }
}
const columnVisibility = ref<Record<string, boolean>>({ ...storedColumns(), junk: false })
/** The visible columns' widths plus Name's minimum: narrower than that, the table scrolls sideways. */
const tableMinRem = computed(() => NAME_MIN + Object.entries(COLUMN_REM).filter(([id]) => columnVisibility.value[id] !== false).reduce((sum, [, rem]) => sum + rem, 0))
watch(columnVisibility, (value) => localStorage.setItem(COLUMNS_KEY, JSON.stringify(value)), { deep: true })
const columnItems = computed<DropdownMenuItem[]>(() =>
  Object.entries(COLUMN_LABELS).map(([id, label]) => ({
    label,
    type: 'checkbox' as const,
    checked: columnVisibility.value[id] !== false,
    onUpdateChecked: (checked: boolean) => (columnVisibility.value = { ...columnVisibility.value, [id]: checked }),
    onSelect: (e: Event) => e.preventDefault(),
  })),
)
</script>

<template>
  <UDashboardPanel id="library" :ui="{ body: 'p-0 sm:p-0 gap-0 overflow-hidden' }">
    <template #header>
      <UDashboardNavbar title="Library" icon="i-lucide-library" :ui="{ left: 'gap-4' }">
        <!-- Views: what the table is about. A view picked from "More" shows as an extra tab while it's active. -->
        <template #trailing>
          <div v-if="view" class="flex items-center gap-1">
            <UTabs v-model="activeView" :items="tabs" :content="false" variant="link" size="sm" color="neutral" />
            <UDropdownMenu :items="statusViews">
              <UButton icon="i-lucide-list-checks" color="neutral" variant="ghost" size="sm" trailing-icon="i-lucide-chevron-down">Status</UButton>
            </UDropdownMenu>
            <UDropdownMenu :items="moreViews">
              <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" size="sm" aria-label="More views" />
            </UDropdownMenu>
          </div>
        </template>
        <template #right>
          <UTooltip :text="`The ${triageCandidates.length.toLocaleString()} shown games without a mark, one at a time, most likely junk first`">
            <UButton icon="i-lucide-gallery-horizontal-end" color="primary" variant="soft" :disabled="!view || triageCandidates.length === 0" @click="startTriage">Triage</UButton>
          </UTooltip>
          <UTooltip text="Owned games and playtime from the Steam Web API, then hidden status and collections from the Steam client when it runs in debug mode. Changes nothing in Steam.">
            <UButton icon="i-lucide-refresh-cw" color="neutral" variant="ghost" :loading="syncing" :disabled="!inDesktopApp || syncing" @click="syncNow">Sync</UButton>
          </UTooltip>
        </template>
      </UDashboardNavbar>

      <UDashboardToolbar v-if="view">
        <template #left>
          <UInput v-model="search" icon="i-lucide-search" placeholder="Search games" variant="soft" class="w-60" />
          <!-- All filters in one place; only the active ones show as chips. -->
          <UPopover :content="{ align: 'start' }">
            <UButton icon="i-lucide-sliders-horizontal" color="neutral" variant="ghost">
              Filters
              <UBadge v-if="chips.length > 0" color="primary" variant="subtle" size="sm">{{ chips.length }}</UBadge>
            </UButton>
            <template #content>
              <!-- Short lists are checkboxes in the panel: a nested select would be a modal layer of its own. -->
              <div class="flex w-[34rem] flex-col gap-4 p-4">
                <div class="grid grid-cols-2 gap-x-6 gap-y-4">
                  <div class="flex flex-col gap-4">
                    <UCheckboxGroup v-model="junk" legend="Junk likelihood" :items="JUNK_ITEMS" />
                    <UCheckboxGroup v-model="bucket" legend="Playtime" :items="BUCKET_ITEMS" />
                    <UCheckboxGroup v-model="mark" legend="Mark" :items="MARK_ITEMS" />
                    <UCheckboxGroup v-model="store" legend="Steam store" :items="STORE_ITEMS" />
                  </div>
                  <div class="flex flex-col gap-4">
                    <UCheckboxGroup v-model="achievements" legend="Achievements" :items="ACHIEVEMENT_ITEMS" />
                    <UCheckboxGroup v-if="view.steamReadAt" v-model="obtained" legend="Obtained" :items="OBTAINED_ITEMS" />
                  </div>
                </div>
                <UFormField v-if="view.steamReadAt" label="Collections" hint="Any of them">
                  <USelectMenu v-model="collection" :items="collectionItems" value-key="value" multiple placeholder="Any collection" :search-input="{ placeholder: 'Filter collections' }" class="w-full" />
                </UFormField>
                <UFormField v-if="tagItems.length > 0" label="Tags" hint="All of them">
                  <USelectMenu v-model="tags" :items="tagItems" value-key="value" multiple placeholder="Any tags" :search-input="{ placeholder: 'Filter tags' }" class="w-full" />
                </UFormField>
                <p class="text-xs text-muted">Within a group a game needs one of the checked options; across groups it needs all.</p>
                <UButton v-if="chips.length > 0" color="neutral" variant="link" icon="i-lucide-x" class="self-start px-0" @click="resetFilters">Clear filters</UButton>
              </div>
            </template>
          </UPopover>
          <div class="flex min-w-0 flex-wrap items-center gap-1.5">
            <UBadge v-for="chip in chips" :key="chip.key" color="neutral" variant="subtle" class="gap-1">
              {{ chip.label }}
              <UButton icon="i-lucide-x" color="neutral" variant="link" size="xs" class="-me-1 p-0" :aria-label="`Remove ${chip.label}`" @click="chip.clear()" />
            </UBadge>
          </div>
        </template>
        <template #right>
          <span class="whitespace-nowrap text-sm tabular-nums text-muted">{{ shownRows.length.toLocaleString() }} games · {{ shownHours.toLocaleString() }} h</span>
          <UTooltip
            v-if="backlogValue"
            :text="`What ${backlogValue.games.toLocaleString()} of these would cost in the Steam store today at regular prices. Giveaways, free games and Family Sharing don't count.`"
          >
            <span class="whitespace-nowrap text-sm tabular-nums text-muted">· {{ backlogValue.text }}</span>
          </UTooltip>
          <UTooltip :text="sortedByJunk ? 'Sorted by junk likelihood. Click to sort by playtime again.' : 'Most likely junk first'">
            <UButton
              icon="i-lucide-ghost"
              color="neutral"
              variant="ghost"
              active-color="primary"
              active-variant="soft"
              :active="sortedByJunk"
              :aria-pressed="sortedByJunk"
              aria-label="Sort by junk likelihood"
              @click="toggleJunkSort"
            />
          </UTooltip>
          <UDropdownMenu :items="columnItems" :content="{ align: 'end' }">
            <UButton icon="i-lucide-columns-3" color="neutral" variant="ghost" aria-label="Columns" />
          </UDropdownMenu>
        </template>
      </UDashboardToolbar>
    </template>

    <template #body>
      <div v-if="!inDesktopApp || error || (inDesktopApp && !loading && !view)" class="flex flex-col gap-4 p-4 sm:p-6">
        <UAlert
          v-if="!inDesktopApp"
          color="warning"
          variant="subtle"
          icon="i-lucide-monitor-x"
          title="Not running inside the desktop app"
          description="Start the app with `pnpm desktop` to load your library."
        />
        <UAlert v-if="error" color="error" variant="subtle" :description="error" />
        <UCard v-if="inDesktopApp && !loading && !view" class="mx-auto mt-8 max-w-lg">
          <div class="flex flex-col items-center gap-3 py-6 text-center">
            <UIcon name="i-lucide-library" class="size-10 text-muted" />
            <template v-if="!steamId">
              <p>Connect your Steam profile and add an API key to get started.</p>
              <div class="flex flex-wrap justify-center gap-2">
                <UButton to="/settings" icon="i-lucide-settings">Open settings</UButton>
                <UButton to="/guide" icon="i-lucide-circle-help" color="neutral" variant="outline">How it works</UButton>
              </div>
            </template>
            <template v-else>
              <p>Profile connected. Load your library from Steam.</p>
              <UButton icon="i-lucide-download" :loading="refreshing" @click="refresh">Load library</UButton>
            </template>
          </div>
        </UCard>
      </div>

      <!-- Only the rows in view are rendered (virtualize; rows are about 62 px high), so libraries of several thousand
           games stay fast. table-fixed keeps the column widths from changing while scrolling.
           Right-click on a row opens its menu (rowItems). Bind @contextmenu, not :on-contextmenu: the prop form replaces
           UContextMenu's own handler instead of merging with it, and the browser menu shows instead. -->
      <UContextMenu v-if="view" :items="contextItems">
        <!-- Pressing on a row and dragging (or holding) opens the wheel (useRowWheel); no text selection, so the drag
             doesn't select any, and no dragging of cover images. -->
        <div ref="menuTrigger" class="flex min-h-0 flex-1 flex-col select-none" @pointerdown="onWheelPointerdown" @dragstart.prevent>
          <UTable
            ref="table"
            v-model:row-selection="rowSelection"
            v-model:sorting="sorting"
            v-model:global-filter="search"
            v-model:column-visibility="columnVisibility"
            :data="rows"
            :columns="columns"
            :loading="loading"
            :virtualize="{ estimateSize: 62 }"
            :ui="{ base: 'table-fixed w-full min-w-(--bx-table-min)' }"
            :style="{ '--bx-table-min': `${tableMinRem}rem` }"
            sticky
            class="min-h-0 flex-1"
            @select="onRowClick"
            @contextmenu="onRowContextmenu"
            @hover="onRowHover"
          >
            <template #empty>
              <div class="flex flex-col items-center gap-2 py-10 text-muted">
                <UIcon name="i-lucide-search-x" class="size-8" />
                <p>No games here{{ chips.length > 0 || search ? ' with these filters' : '' }}.</p>
                <UButton v-if="chips.length > 0" color="neutral" variant="outline" size="sm" @click="resetFilters">Clear filters</UButton>
              </div>
            </template>
          </UTable>
        </div>
      </UContextMenu>
      <RowWheel v-bind="wheel" />

      <!-- Actions for the selection float above the table, so nothing else moves when rows are selected. -->
      <div
        v-if="selectedIds.length > 0"
        class="absolute bottom-5 left-1/2 z-10 flex -translate-x-1/2 items-center gap-1 rounded-lg border border-default bg-default px-2 py-1.5 shadow-lg"
      >
        <span class="px-2 text-sm font-medium">{{ selectedIds.length }} selected</span>
        <USeparator orientation="vertical" class="h-5" />
        <UButton
          v-for="m in MARKS"
          :key="m"
          size="sm"
          :color="markStyle[m].color"
          variant="ghost"
          :icon="markStyle[m].icon"
          @click="markSelected(m)"
        >
          {{ markStyle[m].label }}
        </UButton>
        <UTooltip text="Clear mark">
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-eraser" aria-label="Clear mark" @click="markSelected(null)" />
        </UTooltip>
        <USeparator orientation="vertical" class="h-5" />
        <UDropdownMenu :items="statusMenu" :content="{ side: 'top' }">
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-list-checks" trailing-icon="i-lucide-chevron-up">Status</UButton>
        </UDropdownMenu>
        <UDropdownMenu :items="steamMenu" :content="{ side: 'top' }">
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-folder-sync" trailing-icon="i-lucide-chevron-up">Steam</UButton>
        </UDropdownMenu>
        <UTooltip text="Clear selection">
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-x" aria-label="Clear selection" @click="rowSelection = {}" />
        </UTooltip>
      </div>

      <UModal v-model:open="newCollection.open" title="New collection" description="It's created in Steam when you apply the pending changes.">
        <template #body>
          <form class="flex gap-2" @submit.prevent="addToNewCollection">
            <UInput v-model="newCollection.name" placeholder="Collection name" :maxlength="100" autofocus class="flex-1" />
            <UButton type="submit" :disabled="newCollection.name.trim() === ''">
              Add {{ newCollection.target.rows.length }} game{{ newCollection.target.rows.length === 1 ? '' : 's' }}
            </UButton>
          </form>
        </template>
      </UModal>

      <!-- The details, and triage in the same panel: locked while it runs (Esc ends it), with progress and keys. -->
      <GameSlideover
        v-model:open="panelOpen"
        v-model:tab="detail.tab"
        :entry="detailEntry"
        :row="detailRow"
        :steam-menu="detailSteamMenu"
        :status-menu="detailStatusMenu"
        :locked="triage.state.value === 'running'"
        @mark="detailMark"
        @open-in-steam="detailOpenInSteam"
      >
        <template v-if="triage.state.value !== 'off'" #top>
          <div class="flex items-center gap-3 border-b border-default px-4 py-2.5">
            <UIcon name="i-lucide-gallery-horizontal-end" class="size-4 shrink-0 text-primary" />
            <UProgress :model-value="triage.position.value" :max="Math.max(triage.deck.value.length, 1)" size="sm" class="flex-1" />
            <span class="whitespace-nowrap text-xs tabular-nums text-muted">
              {{ Math.min(triage.position.value + 1, triage.deck.value.length) }} / {{ triage.deck.value.length }} ·
              {{ triage.counts.value.junk }} junk · {{ triage.counts.value.keep }} keep
            </span>
            <UButton v-if="triage.state.value === 'running'" size="xs" color="neutral" variant="ghost" @click="triage.end()">End triage <UKbd value="escape" /></UButton>
          </div>
        </template>
        <template v-if="triage.state.value === 'summary'" #empty>
          <!-- Triage ended: what happened, and the way back in. -->
          <div class="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
            <UIcon :name="triage.done.value ? 'i-lucide-party-popper' : 'i-lucide-pause'" class="size-10 text-primary" />
            <p class="text-lg font-semibold">{{ triage.done.value ? 'That was the last one.' : 'Triage paused.' }}</p>
            <p class="text-sm text-muted">
              {{ triage.counts.value.junk }} marked junk, {{ triage.counts.value.keep }} kept, {{ triage.counts.value.skipped }} skipped.
              Marks stay in the app; rules turn them into changes for Steam, which wait for your review.
            </p>
            <div class="flex flex-wrap justify-center gap-2">
              <UButton v-if="pendingCount > 0" icon="i-lucide-folder-sync" @click="openOutbox">
                Review {{ pendingCount }} change{{ pendingCount === 1 ? '' : 's' }} for Steam
              </UButton>
              <UButton v-if="!triage.done.value" icon="i-lucide-play" @click="triage.resume()">Continue</UButton>
              <UButton color="neutral" variant="outline" icon="i-lucide-undo-2" :disabled="!triage.canUndo.value" @click="triage.undo()">Undo the last one</UButton>
              <UButton color="neutral" variant="ghost" @click="triage.close()">Back to the library</UButton>
            </div>
          </div>
        </template>
        <template v-if="triage.state.value === 'running'" #bottom>
          <TriageBar
            :can-undo="triage.canUndo.value"
            :junk-hint="consequence('junk', detailEntry)"
            :keep-hint="consequence('keep', detailEntry)"
            @decide="triage.decide"
            @undo="triage.undo()"
            @end="triage.end()"
            @open-in-steam="detailOpenInSteam"
          />
        </template>
      </GameSlideover>
    </template>
  </UDashboardPanel>
</template>
