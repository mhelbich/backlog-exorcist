<script setup lang="ts">
import {
  queuedCollectionNames,
  type AchievementSummary,
  type AppKind,
  type GameAchievements,
  type Mark,
  type PendingChange,
  type PlaytimeBucket,
  type StoreReview,
} from '@backlog-exorcist/core'
import type { DropdownMenuItem, TableColumn } from '@nuxt/ui'
import { errorMessage, inDesktopApp, library, openGameInSteam } from '~/lib/services'
import { kindLabels } from '~/lib/labels'
import type { VNode } from 'vue'

interface Row {
  appId: number
  name: string
  headerUrl: string
  playtimeMinutes: number
  lastPlayedAt: number | null
  bucket: PlaytimeBucket
  mark: Mark | null
  /** null until Steam was read, or when Steam doesn't know the app. */
  kind: AppKind | null
  hidden: boolean
  inLibrary: boolean
  collections: readonly string[]
  shared: boolean
  triage: boolean
  /** Queued, not yet in Steam: true will hide, false will unhide. */
  pendingHidden: boolean | null
  pendingAdd: readonly string[]
  pendingRemove: readonly string[]
  /** Store tags, the most voted first; empty until store data was fetched. */
  tags: readonly string[]
  review: StoreReview | null
  /** From the Steam client; null until Steam was read, or when it lists no score. */
  metacritic: number | null
  /** Null when the game has no achievements or they weren't checked yet. */
  achievements: AchievementSummary | null
}

const UButton = resolveComponent('UButton')
const UCheckbox = resolveComponent('UCheckbox')
const UBadge = resolveComponent('UBadge')
const UIcon = resolveComponent('UIcon')
const UTooltip = resolveComponent('UTooltip')
const toast = useToast()

const {
  view,
  steamId,
  loading,
  refreshing,
  readingSteam,
  enriching,
  enrichError,
  syncingAchievements,
  achievementsError,
  error,
  load,
  refresh,
  readFromSteam,
  setMark,
} = useLibrary()
onMounted(load)
const { byApp, edits, queue } = usePendingChanges()

// ---- filters -------------------------------------------------------------
type BucketFilter = PlaytimeBucket | 'all'
type MarkFilter = Mark | 'unmarked' | 'all'
type ShowFilter = 'triage' | 'all' | 'other-apps' | 'shared' | 'hidden' | 'not-in-library' | 'pending'
const search = ref('')
const bucketFilter = ref<BucketFilter>('all')
const markFilter = ref<MarkFilter>('all')
const showFilter = ref<ShowFilter>('triage')
/** 'all', 'none' (games in no collection) or 'c:<name>'. Select items need non-empty values, and the prefix keeps names apart from the two options. */
const collectionFilter = ref('all')
/** Games must have all of these store tags. */
const tagFilter = ref<string[]>([])
const showItems = [
  { label: 'Games to triage', value: 'triage' },
  { label: 'All apps', value: 'all' },
  { label: 'Playtests, tools & more', value: 'other-apps' },
  { label: 'Family shared', value: 'shared' },
  { label: 'Hidden in Steam', value: 'hidden' },
  { label: 'Not in Steam library', value: 'not-in-library' },
  { label: 'With pending changes', value: 'pending' },
] satisfies { label: string; value: ShowFilter }[]
const collectionItems = computed(() => {
  const names = new Set((view.value?.entries ?? []).flatMap((e) => e.steam?.collections ?? []))
  return [
    { label: 'All collections', value: 'all' },
    { label: 'In no collection', value: 'none' },
    ...[...names].sort((a, b) => a.localeCompare(b)).map((name) => ({ label: name, value: `c:${name}` })),
  ]
})
function shown(row: Row): boolean {
  switch (showFilter.value) {
    case 'triage':
      return row.triage
    case 'all':
      return true
    case 'other-apps':
      return !row.triage && row.inLibrary
    case 'shared':
      return row.shared
    case 'hidden':
      return row.hidden
    case 'not-in-library':
      return !row.inLibrary
    case 'pending':
      return row.pendingHidden !== null || row.pendingAdd.length > 0 || row.pendingRemove.length > 0
  }
}
function inCollection(row: Row): boolean {
  if (collectionFilter.value === 'all') return true
  if (collectionFilter.value === 'none') return row.collections.length === 0
  return row.collections.includes(collectionFilter.value.slice(2))
}
/** Tags of the games in the library, the most common first, with how many games have them. */
const tagItems = computed(() => {
  const counts = new Map<string, number>()
  for (const e of view.value?.entries ?? []) for (const tag of e.store?.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  return [...counts]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ label: `${tag} (${count})`, value: tag }))
})
const hasTags = (row: Row) => tagFilter.value.every((tag) => row.tags.includes(tag))

type AchievementFilter = 'all' | 'perfect' | 'almost' | 'doable' | 'started' | 'not-started' | 'none'
const achievementFilter = ref<AchievementFilter>('all')
const achievementItems = [
  { label: 'All achievements', value: 'all' },
  { label: '100%', value: 'perfect' },
  { label: 'Almost there (80%+)', value: 'almost' },
  { label: 'Started, none need others', value: 'doable' },
  { label: 'Started', value: 'started' },
  { label: 'Not started', value: 'not-started' },
  { label: 'No achievements', value: 'none' },
] satisfies { label: string; value: AchievementFilter }[]
function achievementsMatch({ achievements: a }: Row): boolean {
  const started = a !== null && !a.perfect && (a.unlocked ?? 0) > 0
  switch (achievementFilter.value) {
    case 'all':
      return true
    case 'perfect':
      return a?.perfect === true
    case 'almost':
      return started && (a.percent ?? 0) >= 80
    case 'doable':
      return started && a.multiplayerLeft === 0
    case 'started':
      return started
    case 'not-started':
      return a !== null && a.unlocked === 0
    case 'none':
      return a === null
  }
}

const bucketItems = [
  { label: 'All playtime', value: 'all' },
  { label: 'Never played', value: 'never' },
  { label: 'Under 1 hour', value: 'under-1h' },
  { label: '1 hour or more', value: 'played' },
] satisfies { label: string; value: BucketFilter }[]
const markItems = [
  { label: 'All marks', value: 'all' },
  { label: 'Unmarked', value: 'unmarked' },
  { label: 'Keep', value: 'keep' },
  { label: 'Junk', value: 'junk' },
  { label: 'Play next', value: 'play-next' },
  { label: 'Completed', value: 'completed' },
] satisfies { label: string; value: MarkFilter }[]

const rows = computed<Row[]>(() =>
  (view.value?.entries ?? [])
    .filter((e) => bucketFilter.value === 'all' || e.bucket === bucketFilter.value)
    .filter((e) => markFilter.value === 'all' || (e.mark ?? 'unmarked') === markFilter.value)
    .map((e): Row => {
      const pending = byApp.value.get(e.game.appId)
      return {
        appId: e.game.appId,
        name: e.game.name,
        headerUrl: e.images.header,
        playtimeMinutes: e.game.playtimeMinutes,
        lastPlayedAt: e.game.lastPlayedAt?.getTime() ?? null,
        bucket: e.bucket,
        mark: e.mark,
        kind: e.steam?.kind ?? null,
        hidden: e.steam?.hidden ?? false,
        inLibrary: e.steam?.inLibrary ?? true,
        collections: e.steam?.collections ?? [],
        shared: e.steam?.sharedBy != null,
        triage: e.triage,
        pendingHidden: pending?.hidden ?? null,
        pendingAdd: pending?.add ?? [],
        pendingRemove: pending?.remove ?? [],
        tags: e.store?.tags ?? [],
        review: e.store?.review ?? null,
        metacritic: e.steam?.metacriticScore ?? null,
        achievements: e.achievements,
      }
    })
    .filter((row) => shown(row) && inCollection(row) && hasTags(row) && achievementsMatch(row)),
)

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
watch([bucketFilter, markFilter, showFilter, collectionFilter, tagFilter, search], () => (rowSelection.value = {}))
const selectedIds = computed<number[]>(() => {
  void rowSelection.value // re-evaluate when the selection changes
  return table.value?.tableApi?.getSelectedRowModel().rows.map((r) => r.original.appId) ?? []
})
/** Rows the table shows after its own search filter, which `rows` doesn't include. */
const shownCount = computed(() => {
  void search.value // re-evaluate when the search or the rows change
  void rows.value
  return table.value?.tableApi?.getRowModel().rows.length ?? rows.value.length
})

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

async function loadFromSteam() {
  if (await readFromSteam()) {
    toast.add({ title: 'Read from Steam', description: 'Hidden status, collections and app types are up to date.', color: 'success' })
  }
}

// ---- actions: marks and Steam edits (queued, applied on the Steam page) ----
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
    description: 'Queued. Nothing changes in Steam until you apply it on the Steam page.',
    actions: [{ label: 'Review', color: 'neutral', variant: 'outline', onClick: () => void navigateTo('/steam') }],
  })
}
const addTo = (target: Target, name: string) =>
  queueFor(target, `Add to "${name}"`, (appId) => ({ kind: 'collection', appId, collection: name, member: true }))

async function markFor(target: Target, mark: Mark | null) {
  const ids = target.rows.map((r) => r.appId)
  if (ids.length === 0) return
  if (target.fromSelection) rowSelection.value = {}
  await setMark(ids, mark)
}
const markSelected = (mark: Mark | null) => markFor({ rows: selectedRows.value, fromSelection: true }, mark)

const markActions: { mark: Mark; icon: string }[] = [
  { mark: 'keep', icon: 'i-lucide-heart' },
  { mark: 'junk', icon: 'i-lucide-ghost' },
  { mark: 'play-next', icon: 'i-lucide-gamepad-2' },
  { mark: 'completed', icon: 'i-lucide-trophy' },
]

/** Whether the game is (or, with queued changes, will be) hidden / in the collection. */
const willBeHidden = (row: Row) => row.pendingHidden ?? row.hidden
const willBeIn = (row: Row, name: string) =>
  !row.pendingRemove.includes(name) && (row.collections.includes(name) || row.pendingAdd.includes(name))

/**
 * Checked when all games match. Menu checkboxes have no partial state, so a mixed selection
 * says how many match in the label instead.
 */
function checkState(rows: readonly Row[], label: string, test: (row: Row) => boolean) {
  const count = rows.filter(test).length
  const all = count === rows.length && count > 0
  return { checked: all, label: count > 0 && !all ? `${label} (${count} of ${rows.length})` : label }
}

function steamItems(target: Target): DropdownMenuItem[][] {
  const hidden = checkState(target.rows, 'Hidden in Steam', willBeHidden)
  // Collections the app can change, plus new ones that are only queued so far.
  const names = [...new Set([...writableCollections.value, ...target.rows.flatMap((r) => r.pendingAdd)])].sort((a, b) =>
    a.localeCompare(b),
  )
  const collectionItems = names.map((name): DropdownMenuItem => {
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
  return [
    [
      {
        label: hidden.label,
        type: 'checkbox',
        checked: hidden.checked,
        onSelect: () =>
          hidden.checked
            ? queueFor(target, 'Unhide in Steam', (appId) => ({ kind: 'hidden', appId, hidden: false }))
            : queueFor(target, 'Hide in Steam', (appId) => ({ kind: 'hidden', appId, hidden: true })),
      },
      {
        label: 'Collections',
        icon: 'i-lucide-folder',
        // An empty group still renders as a gap, so it's left out when Steam has no collections (or wasn't read).
        children: [
          collectionItems,
          [{ label: 'New collection…', icon: 'i-lucide-plus', onSelect: () => { openNewCollection(target) } }],
        ].filter((group) => group.length > 0),
      },
    ],
  ]
}

const steamMenu = computed(() => steamItems({ rows: selectedRows.value, fromSelection: true }))

/** Everything for one game, opened by right-clicking its row. */
function rowItems(row: Row): DropdownMenuItem[][] {
  const target: Target = { rows: [row], fromSelection: false }
  return [
    [
      { label: 'Open in Steam', icon: 'i-lucide-external-link', onSelect: () => openGame(row) },
      ...(row.achievements === null ? [] : [{ label: 'Achievements…', icon: 'i-lucide-medal', onSelect: () => void openAchievements(row) }]),
    ],
    [
      {
        label: 'Mark as',
        icon: 'i-lucide-tag',
        children: [
          markActions.map(({ mark, icon }) => ({
            label: markBadge[mark].label,
            icon,
            color: markBadge[mark].color,
            type: 'checkbox' as const,
            checked: row.mark === mark,
            onSelect: () => markFor(target, mark),
          })),
          [{ label: 'Clear mark', icon: 'i-lucide-eraser', disabled: row.mark === null, onSelect: () => markFor(target, null) }],
        ],
      },
    ],
    ...steamItems(target),
  ]
}

const contextItems = ref<DropdownMenuItem[][]>([])
function onRowContextmenu(_e: Event, row: TableRowHandle) {
  contextItems.value = rowItems(row.original)
}

/** The achievement list of one game, opened from its menu. */
const achievementDetail = reactive({ open: false, name: '', data: null as GameAchievements | null, error: null as string | null })
async function openAchievements(row: Row) {
  Object.assign(achievementDetail, { open: true, name: row.name, data: null, error: null })
  try {
    achievementDetail.data = await library.getAchievements(row.appId)
  } catch (e) {
    achievementDetail.error = errorMessage(e)
  }
}
const detailSummary = computed(() => achievementDetail.data?.summary ?? null)
const detailSegments = computed(() => (detailSummary.value ? setSegments(detailSummary.value) : []))
/** The set's color in the bar; null for sets that aren't counted. A game without sets has one segment. */
const setColor = (id: number) => detailSegments.value.find((s) => s.id === id || s.id === -1)?.color ?? null
const sharePercent = (p: number | null) => (p === null ? '' : `${p < 10 ? p.toFixed(1) : Math.round(p)}%`)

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

// ---- columns -------------------------------------------------------------
const hours = (minutes: number) => (minutes === 0 ? '—' : `${(minutes / 60).toFixed(1)} h`)
const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const markBadge: Record<Mark, { label: string; color: 'success' | 'error' | 'info' | 'warning' }> = {
  keep: { label: 'Keep', color: 'success' },
  junk: { label: 'Junk', color: 'error' },
  'play-next': { label: 'Play next', color: 'info' },
  completed: { label: 'Completed', color: 'warning' },
}

/** Kind (when it isn't a plain game), hidden and "not in library" as small badges. */
function steamBadges(row: Row) {
  const badges = []
  if (row.kind !== null && row.kind !== 'game') {
    badges.push(h(UBadge, { color: 'neutral', variant: 'outline', size: 'sm' }, () => kindLabels[row.kind ?? 'other']))
  }
  if (row.shared) badges.push(h(UBadge, { color: 'info', variant: 'subtle', size: 'sm', icon: 'i-lucide-users' }, () => 'Family shared'))
  if (row.hidden) badges.push(h(UBadge, { color: 'neutral', variant: 'subtle', size: 'sm', icon: 'i-lucide-eye-off' }, () => 'Hidden'))
  if (!row.inLibrary) badges.push(h(UBadge, { color: 'warning', variant: 'subtle', size: 'sm' }, () => 'Not in library'))
  if (row.pendingHidden !== null) {
    const label = row.pendingHidden ? 'Will hide' : 'Will unhide'
    badges.push(h(UBadge, { color: 'primary', variant: 'outline', size: 'sm', icon: 'i-lucide-clock' }, () => label))
  }
  return h('div', { class: 'flex flex-wrap gap-1' }, badges)
}

/** Collections in Steam, with queued additions (outlined, +) and removals (struck through). */
function collectionBadges(row: Row) {
  const all = [
    ...row.collections.map((name) => ({ name, state: row.pendingRemove.includes(name) ? 'remove' : 'in' })),
    ...row.pendingAdd.filter((name) => !row.collections.includes(name)).map((name) => ({ name, state: 'add' })),
  ]
  const visible = all.slice(0, 3)
  const more = all.length - visible.length
  const badge = ({ name, state }: { name: string; state: string }) => {
    if (state === 'add') return h(UBadge, { color: 'primary', variant: 'outline', size: 'sm', icon: 'i-lucide-plus' }, () => name)
    if (state === 'remove') return h(UBadge, { color: 'neutral', variant: 'outline', size: 'sm', class: 'line-through' }, () => name)
    return h(UBadge, { color: 'primary', variant: 'soft', size: 'sm' }, () => name)
  }
  return h('div', { class: 'flex flex-wrap gap-1' }, [
    ...visible.map(badge),
    ...(more > 0 ? [h(UBadge, { color: 'neutral', variant: 'soft', size: 'sm' }, () => `+${more}`)] : []),
  ])
}

/**
 * Review share, colored like Steam's wording: Mostly Positive and up (score 6 to 9), Mixed (5),
 * Mostly Negative and down (1 to 4); muted with too few reviews to score (0).
 */
function reviewCell(review: StoreReview | null) {
  if (review === null) return h('span', { class: 'text-muted' }, '—')
  const color =
    review.score === 0 ? 'text-muted' : review.score >= 6 ? 'text-success' : review.score === 5 ? 'text-warning' : 'text-error'
  const count = compactNumber.format(review.count)
  return h(UTooltip, { text: `${review.label || 'Too few reviews to score'}: ${review.count.toLocaleString()} reviews` }, () =>
    h('span', { class: 'tabular-nums' }, [
      h('span', { class: `font-medium ${color}` }, `${review.percent}%`),
      h('span', { class: 'ms-1.5 text-xs text-muted' }, count),
    ]),
  )
}
const compactNumber = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

/** One color per counted set, in the schema's order (base game first); literal class names for Tailwind. */
const SET_COLORS = ['bg-primary', 'bg-info', 'bg-warning', 'bg-secondary', 'bg-error'] as const

interface SetSegment {
  id: number
  total: number
  unlocked: number
  color: string
}

/** The counted sets as bar segments; a game without sets is one segment. All green at 100%. */
function setSegments(a: AchievementSummary): SetSegment[] {
  const counted = a.sets.filter((s) => s.achievable && !s.archived)
  const parts = counted.length > 0 ? counted : [{ id: -1, total: a.total, unlocked: a.unlocked ?? 0 }]
  return parts.map((s, i) => ({
    id: s.id,
    total: s.total,
    unlocked: s.unlocked,
    color: a.perfect ? 'bg-success' : (SET_COLORS[i % SET_COLORS.length] ?? 'bg-primary'),
  }))
}

/** A bar split into one segment per counted set, each as wide as its share of the achievements. */
function segmentedBar(segments: readonly SetSegment[], size: string) {
  return h(
    'span',
    { class: `flex shrink-0 gap-px ${size}` },
    segments.map((s) =>
      h('span', { class: 'h-full overflow-hidden rounded-full bg-elevated', style: { flex: `${Math.max(s.total, 1)} 1 0` } }, [
        h('span', { class: `block h-full ${s.color}`, style: { width: `${s.total === 0 ? 0 : Math.floor((s.unlocked / s.total) * 100)}%` } }),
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
    void openAchievements(row)
  }
  const button = (children: VNode[]) =>
    h(UButton, { color: 'neutral', variant: 'ghost', size: 'sm', class: '-mx-2.5 gap-2 tabular-nums', 'aria-label': `Achievements of ${row.name}`, onClick: open }, () => children)
  if (a.private) return button([h(UIcon, { name: 'i-lucide-eye-off', class: 'size-4 text-muted' }), h('span', { class: 'text-muted' }, 'private')])
  const unknown = a.unlocked === null
  const tone = a.perfect ? 'font-medium text-success' : unknown || a.unlocked === 0 ? 'text-muted' : ''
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

/** Critic score in Metacritic's bands: 75 and up favorable, 50 to 74 mixed, below 50 unfavorable. */
function metacriticCell(score: number | null) {
  if (score === null) return h('span', { class: 'text-muted' }, '—')
  const color = score >= 75 ? 'text-success' : score >= 50 ? 'text-warning' : 'text-error'
  return h(UTooltip, { text: `Metacritic critic score: ${score} of 100` }, () => h('span', { class: `tabular-nums font-medium ${color}` }, String(score)))
}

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

/**
 * Fixed column widths: the table is virtualized, and with automatic layout the columns would be
 * sized by whichever rows happen to be rendered, so they would jump while scrolling. Name takes the rest.
 */
const width = (w: string) => ({ class: { th: w } })

const columns: TableColumn<Row>[] = [
  {
    id: 'select',
    meta: width('w-12'),
    header: ({ table: t }) =>
      h(UCheckbox, {
        modelValue: t.getIsSomeRowsSelected() ? 'indeterminate' : t.getIsAllRowsSelected(),
        'onUpdate:modelValue': (value: boolean | 'indeterminate') => { t.toggleAllRowsSelected(value === true) },
        'aria-label': 'Select all',
      }),
    cell: ({ row }) =>
      h(UCheckbox, {
        modelValue: row.getIsSelected(),
        'onUpdate:modelValue': (value: boolean | 'indeterminate') => { row.toggleSelected(value === true) },
        'aria-label': 'Select game',
      }),
  },
  {
    id: 'cover',
    meta: width('w-32'),
    header: '',
    cell: ({ row }) =>
      h('img', {
        src: row.original.headerUrl,
        alt: '',
        loading: 'lazy',
        class: 'h-[45px] w-24 rounded object-cover bg-elevated',
        onError: (event: Event) => { (event.target as HTMLImageElement).style.visibility = 'hidden' },
      }),
  },
  {
    accessorKey: 'name',
    header: ({ column }) => sortButton(column, 'Name'),
    // Name, and the top store tags below it; the tooltip has the full name and every tag.
    cell: ({ row }) => {
      const { name, tags } = row.original
      return h(
        UTooltip,
        { text: tags.length > 0 ? `${name} · ${tags.join(', ')}` : name, delayDuration: 600, content: { align: 'start' } },
        () =>
          h('div', { class: 'min-w-0' }, [
            h('div', { class: 'truncate font-medium' }, name),
            tags.length > 0 ? h('div', { class: 'truncate text-xs text-muted' }, tags.slice(0, 4).join(' · ')) : null,
          ]),
      )
    },
  },
  {
    id: 'reviews',
    meta: width('w-28'),
    accessorFn: (row) => row.review?.percent,
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Reviews'),
    cell: ({ row }) => reviewCell(row.original.review),
  },
  {
    id: 'metacritic',
    meta: width('w-28'),
    accessorFn: (row) => row.metacritic ?? undefined,
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Metacritic'),
    cell: ({ row }) => metacriticCell(row.original.metacritic),
  },
  {
    id: 'steam',
    meta: width('w-36'),
    header: 'Steam',
    cell: ({ row }) => steamBadges(row.original),
  },
  {
    id: 'collections',
    meta: width('w-56'),
    header: 'Collections',
    cell: ({ row }) => collectionBadges(row.original),
  },
  {
    id: 'achievements',
    meta: width('w-44'),
    // 100% sorts above 99%, unknown progress and games without achievements last.
    accessorFn: (row) => row.achievements?.percent ?? undefined,
    sortUndefined: 'last',
    header: ({ column }) => sortButton(column, 'Achievements'),
    cell: ({ row }) => achievementCell(row.original),
  },
  {
    accessorKey: 'playtimeMinutes',
    meta: width('w-28'),
    header: ({ column }) => sortButton(column, 'Playtime'),
    cell: ({ row }) => h('span', { class: 'tabular-nums' }, hours(row.original.playtimeMinutes)),
  },
  {
    accessorKey: 'lastPlayedAt',
    meta: width('w-36'),
    header: ({ column }) => sortButton(column, 'Last played'),
    sortUndefined: 'last',
    cell: ({ row }) => {
      const at = row.original.lastPlayedAt
      return h('span', { class: at === null ? 'text-muted' : '' }, at === null ? 'never' : dateFormat.format(at))
    },
  },
  {
    accessorKey: 'mark',
    meta: width('w-28'),
    header: 'Mark',
    cell: ({ row }) => {
      const mark = row.original.mark
      return mark === null ? '' : h(UBadge, { color: markBadge[mark].color, variant: 'subtle' }, () => markBadge[mark].label)
    },
  },
]
const sorting = ref([{ id: 'playtimeMinutes', desc: true }])

function ago(at: Date | null | undefined): string | null {
  if (!at) return null
  const minutes = Math.round((at.getTime() - Date.now()) / 60000)
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (Math.abs(minutes) < 60) return format.format(minutes, 'minute')
  if (Math.abs(minutes) < 60 * 48) return format.format(Math.round(minutes / 60), 'hour')
  return format.format(Math.round(minutes / 1440), 'day')
}
const fetchedAgo = computed(() => ago(view.value?.fetchedAt))
/** Whether a background status sits before "fetched …" in the summary row (it then carries ml-auto). */
const statusShown = computed(
  () => enriching.value !== null || syncingAchievements.value !== null || enrichError.value !== null || achievementsError.value !== null,
)
const steamReadAgo = computed(() => ago(view.value?.steamReadAt))
</script>

<template>
  <!-- Fills <main>; everything above the table stays put and only the table body scrolls (header is sticky). -->
  <div class="flex min-h-0 flex-1 flex-col gap-4">
    <UAlert
      v-if="!inDesktopApp"
      color="warning"
      variant="subtle"
      icon="i-lucide-monitor-x"
      title="Not running inside the desktop app"
      description="Start the app with `pnpm tauri dev` to load your library."
    />
    <UAlert v-if="error" color="error" variant="subtle" :description="error" />

    <!-- Empty states -->
    <UCard v-if="inDesktopApp && !loading && !view" class="mx-auto max-w-lg">
      <div class="flex flex-col items-center gap-3 py-6 text-center">
        <UIcon name="i-lucide-library" class="size-10 text-muted" />
        <template v-if="!steamId">
          <p>Connect your Steam profile and add an API key to get started.</p>
          <UButton to="/settings" icon="i-lucide-settings">Open settings</UButton>
        </template>
        <template v-else>
          <p>Profile connected. Load your library from Steam.</p>
          <UButton icon="i-lucide-download" :loading="refreshing" @click="refresh">Load library</UButton>
        </template>
      </div>
    </UCard>

    <template v-if="view">
      <!-- Summary -->
      <div class="flex flex-wrap items-center gap-2 text-sm">
        <UBadge color="neutral" variant="outline">{{ view.summary.total }} games to triage</UBadge>
        <UBadge color="neutral" variant="outline">{{ Math.round(view.summary.totalPlaytimeMinutes / 60).toLocaleString() }} h</UBadge>
        <UBadge color="neutral" variant="subtle">never played {{ view.summary.byBucket.never }}</UBadge>
        <UBadge color="neutral" variant="subtle">under 1h {{ view.summary.byBucket['under-1h'] }}</UBadge>
        <UBadge color="neutral" variant="subtle">1h+ {{ view.summary.byBucket.played }}</UBadge>
        <UBadge color="success" variant="subtle">keep {{ view.summary.byMark.keep }}</UBadge>
        <UBadge color="error" variant="subtle">junk {{ view.summary.byMark.junk }}</UBadge>
        <UBadge color="info" variant="subtle">play next {{ view.summary.byMark['play-next'] }}</UBadge>
        <UBadge color="warning" variant="subtle">completed {{ view.summary.byMark.completed }}</UBadge>
        <span v-if="enriching" class="ml-auto flex items-center gap-1.5 text-muted">
          <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
          Store data {{ enriching.done }} of {{ enriching.total }}
        </span>
        <span v-else-if="syncingAchievements" class="ml-auto flex items-center gap-1.5 text-muted">
          <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
          {{ syncingAchievements.total > 0 ? `Achievements ${syncingAchievements.done} of ${syncingAchievements.total}` : 'Checking achievements' }}
        </span>
        <UTooltip v-else-if="enrichError" :text="`Store data: ${enrichError} It's tried again on the next refresh.`">
          <UBadge class="ml-auto" color="warning" variant="subtle" icon="i-lucide-triangle-alert">Store data incomplete</UBadge>
        </UTooltip>
        <UTooltip v-else-if="achievementsError" :text="`Achievements: ${achievementsError} It's tried again on the next refresh.`">
          <UBadge class="ml-auto" color="warning" variant="subtle" icon="i-lucide-triangle-alert">Achievements incomplete</UBadge>
        </UTooltip>
        <span :class="statusShown ? 'text-muted' : 'ml-auto text-muted'">fetched {{ fetchedAgo }}</span>
        <UButton size="sm" variant="outline" color="neutral" icon="i-lucide-refresh-cw" :loading="refreshing" @click="refresh">
          Refresh
        </UButton>
        <span class="text-muted">{{ steamReadAgo ? `Steam read ${steamReadAgo}` : 'Steam not read yet' }}</span>
        <UTooltip text="Reads hidden status, collections and app types from the Steam client (needs debug mode, see the Steam page). Changes nothing.">
          <UButton size="sm" variant="outline" color="neutral" icon="i-lucide-folder-sync" :loading="readingSteam" @click="loadFromSteam">
            Read from Steam
          </UButton>
        </UTooltip>
      </div>

      <!-- Toolbar -->
      <div class="flex flex-wrap items-center gap-2">
        <UInput v-model="search" icon="i-lucide-search" placeholder="Search games" class="w-64" />
        <USelect v-model="bucketFilter" :items="bucketItems" class="w-44" />
        <USelect v-model="markFilter" :items="markItems" class="w-36" />
        <USelect v-model="showFilter" :items="showItems" class="w-52" />
        <USelect v-if="view.steamReadAt" v-model="collectionFilter" :items="collectionItems" class="w-44" />
        <USelectMenu
          v-if="tagItems.length > 0"
          v-model="tagFilter"
          :items="tagItems"
          value-key="value"
          multiple
          icon="i-lucide-tags"
          placeholder="Tags"
          :search-input="{ placeholder: 'Filter tags' }"
          class="w-56"
        />
        <USelect v-model="achievementFilter" :items="achievementItems" class="w-56" />
        <span class="text-sm text-muted">{{ shownCount }} shown · right-click a game for more</span>
        <div v-if="selectedIds.length > 0" class="ml-auto flex items-center gap-2">
          <span class="text-sm">{{ selectedIds.length }} selected</span>
          <UButton size="sm" color="success" variant="soft" icon="i-lucide-heart" @click="markSelected('keep')">Keep</UButton>
          <UButton size="sm" color="error" variant="soft" icon="i-lucide-ghost" @click="markSelected('junk')">Junk</UButton>
          <UButton size="sm" color="info" variant="soft" icon="i-lucide-gamepad-2" @click="markSelected('play-next')">Play next</UButton>
          <UButton size="sm" color="warning" variant="soft" icon="i-lucide-trophy" @click="markSelected('completed')">Completed</UButton>
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-eraser" @click="markSelected(null)">Clear</UButton>
          <UDropdownMenu :items="steamMenu">
            <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-folder-sync" trailing-icon="i-lucide-chevron-down">
              Steam
            </UButton>
          </UDropdownMenu>
        </div>
      </div>

      <!-- Only the rows in view are rendered (virtualize; rows are about 62 px high), so libraries of several thousand
           games stay fast. table-fixed keeps the column widths from changing while scrolling.
           Right-click on a row opens its menu (rowItems). Bind @contextmenu, not :on-contextmenu: the prop form replaces
           UContextMenu's own handler instead of merging with it, and the browser menu shows instead. -->
      <UContextMenu :items="contextItems">
        <UTable
          ref="table"
          v-model:row-selection="rowSelection"
          v-model:sorting="sorting"
          v-model:global-filter="search"
          :data="rows"
          :columns="columns"
          :loading="loading"
          :virtualize="{ estimateSize: 62 }"
          :ui="{ base: 'table-fixed w-full' }"
          sticky
          class="min-h-0 flex-1"
          @select="onRowClick"
          @contextmenu="onRowContextmenu"
        />
      </UContextMenu>
    </template>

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

    <!-- Details of one game's achievements, from the Achievements cell or the row menu. -->
    <USlideover
      v-model:open="achievementDetail.open"
      :title="achievementDetail.name"
      description="What's left first, most common first. Shares are of all players on Steam."
      :ui="{ content: 'max-w-xl' }"
    >
      <template #body>
        <UAlert v-if="achievementDetail.error" color="error" variant="subtle" :description="achievementDetail.error" />
        <p v-else-if="achievementDetail.data === null" class="text-sm text-muted">Loading…</p>
        <p v-else-if="achievementDetail.data.summary?.private" class="text-sm text-muted">
          This game is marked as private in Steam, and Steam doesn't share the achievements of private games, not even with
          your own API key.
        </p>
        <p v-else-if="achievementDetail.data.groups === null" class="text-sm text-muted">
          Not fetched yet: games you haven't played need no list, the others follow in the background.
        </p>
        <div v-else class="flex flex-col gap-6">
          <!-- Overview: counted progress, one bar segment per counted set, and a legend in the same colors. -->
          <div v-if="detailSummary" class="flex flex-col gap-3">
            <div class="flex items-center gap-3">
              <span class="text-2xl font-semibold tabular-nums">{{ detailSummary.unlocked ?? '?' }} / {{ detailSummary.total }}</span>
              <UBadge v-if="detailSummary.perfect" color="success" variant="subtle" icon="i-lucide-medal">100%</UBadge>
              <span v-else class="text-muted tabular-nums">{{ detailSummary.percent }}%</span>
            </div>
            <div class="flex h-2.5 w-full gap-0.5">
              <span
                v-for="s in detailSegments"
                :key="s.id"
                class="h-full overflow-hidden rounded-full bg-elevated"
                :style="{ flex: `${Math.max(s.total, 1)} 1 0` }"
              >
                <span class="block h-full" :class="s.color" :style="{ width: `${s.total === 0 ? 0 : Math.floor((s.unlocked / s.total) * 100)}%` }" />
              </span>
            </div>
            <ul v-if="detailSummary.sets.length > 0" class="flex flex-col gap-1 text-sm">
              <li v-for="s in detailSummary.sets" :key="s.id" class="flex items-center gap-2">
                <span class="size-2.5 shrink-0 rounded-full" :class="setColor(s.id) ?? 'bg-accented'" />
                <span :class="s.achievable && !s.archived ? '' : 'text-muted'">{{ s.name }}</span>
                <UBadge v-if="s.dlc" color="neutral" variant="outline" size="sm">DLC</UBadge>
                <span v-if="!s.achievable" class="text-xs text-muted">not owned, not counted</span>
                <span v-else-if="s.archived" class="text-xs text-muted">archived, not counted</span>
                <span class="ml-auto tabular-nums text-muted">{{ s.unlocked }} / {{ s.total }}</span>
              </li>
            </ul>
            <div class="flex flex-wrap gap-2">
              <UBadge v-if="detailSummary.rarestLeftPercent !== null" color="neutral" variant="subtle" icon="i-lucide-gem">
                Rarest left: {{ sharePercent(detailSummary.rarestLeftPercent) }} of players
              </UBadge>
              <UBadge v-if="detailSummary.multiplayerLeft > 0" color="warning" variant="subtle" icon="i-lucide-users">
                {{ detailSummary.multiplayerLeft }} may need other players
              </UBadge>
              <UBadge v-if="detailSummary.notCounted > 0" color="neutral" variant="subtle" icon="i-lucide-circle-slash">
                {{ detailSummary.notCounted }} not counted
              </UBadge>
            </div>
          </div>

          <!-- One section per set: what's left first (most common first), then unlocked (newest first), archived last. -->
          <section v-for="g in achievementDetail.data.groups" :key="g.id" class="flex flex-col gap-2" :class="g.counted ? '' : 'opacity-70'">
            <div class="flex items-center gap-2 border-b border-default pb-1">
              <span class="size-2.5 shrink-0 rounded-full" :class="setColor(g.id) ?? 'bg-accented'" />
              <h3 class="text-sm font-semibold">{{ g.name }}</h3>
              <span class="ml-auto text-sm tabular-nums text-muted">{{ g.unlocked }} / {{ g.total }}</span>
            </div>
            <div v-for="a in g.achievements" :key="a.id" class="flex items-start gap-3 text-sm" :class="a.archived ? 'opacity-60' : ''">
              <UIcon
                :name="a.archived ? 'i-lucide-archive' : a.unlockedAt ? 'i-lucide-check' : 'i-lucide-lock'"
                class="mt-0.5 size-4 shrink-0"
                :class="a.unlockedAt && !a.archived ? 'text-success' : 'text-muted'"
              />
              <div class="min-w-0 flex-1">
                <div class="font-medium">{{ a.name }}</div>
                <div class="text-muted">{{ a.description || (a.hidden ? 'Hidden until unlocked' : '') }}</div>
                <div v-if="a.progress && !a.unlockedAt && !a.archived" class="mt-1 flex items-center gap-2 text-xs tabular-nums text-muted">
                  <span class="h-1 w-24 overflow-hidden rounded-full bg-elevated">
                    <span class="block h-full rounded-full bg-primary" :style="{ width: `${Math.floor((a.progress.current / a.progress.max) * 100)}%` }" />
                  </span>
                  {{ a.progress.current.toLocaleString() }} / {{ a.progress.max.toLocaleString() }}
                </div>
              </div>
              <UTooltip v-if="a.maybeMultiplayer && !a.unlockedAt && !a.archived" text="Its name or description mentions other players">
                <UIcon name="i-lucide-users" class="mt-0.5 size-4 shrink-0 text-warning" />
              </UTooltip>
              <span v-if="a.archived" class="shrink-0 text-muted">archived</span>
              <span v-else-if="a.unlockedAt" class="shrink-0 text-muted">{{ dateFormat.format(a.unlockedAt) }}</span>
              <span v-else class="w-14 shrink-0 text-right tabular-nums" :class="(a.globalPercent ?? 100) < 5 ? 'text-error' : 'text-muted'">
                {{ sharePercent(a.globalPercent) }}
              </span>
            </div>
          </section>
        </div>
      </template>
    </USlideover>
  </div>
</template>
