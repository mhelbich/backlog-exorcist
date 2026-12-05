<script setup lang="ts">
import type { AppKind, Mark, PlaytimeBucket } from '@backlog-exorcist/core'
import type { TableColumn } from '@nuxt/ui'
import { errorMessage, inDesktopApp, openGameInSteam } from '~/lib/services'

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
}

const UButton = resolveComponent('UButton')
const UCheckbox = resolveComponent('UCheckbox')
const UBadge = resolveComponent('UBadge')
const UTooltip = resolveComponent('UTooltip')
const toast = useToast()

const { view, steamId, loading, refreshing, readingSteam, error, load, refresh, readFromSteam, setMark } = useLibrary()
onMounted(load)

// ---- filters -------------------------------------------------------------
type BucketFilter = PlaytimeBucket | 'all'
type MarkFilter = Mark | 'unmarked' | 'all'
type ShowFilter = 'triage' | 'all' | 'other-apps' | 'shared' | 'hidden' | 'not-in-library'
const search = ref('')
const bucketFilter = ref<BucketFilter>('all')
const markFilter = ref<MarkFilter>('all')
const showFilter = ref<ShowFilter>('triage')
/** 'all', 'none' (games in no collection) or 'c:<name>'. Select items need non-empty values, and the prefix keeps names apart from the two options. */
const collectionFilter = ref('all')
const showItems = [
  { label: 'Games to triage', value: 'triage' },
  { label: 'All apps', value: 'all' },
  { label: 'Playtests, tools & more', value: 'other-apps' },
  { label: 'Family shared', value: 'shared' },
  { label: 'Hidden in Steam', value: 'hidden' },
  { label: 'Not in Steam library', value: 'not-in-library' },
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
  }
}
function inCollection(row: Row): boolean {
  if (collectionFilter.value === 'all') return true
  if (collectionFilter.value === 'none') return row.collections.length === 0
  return row.collections.includes(collectionFilter.value.slice(2))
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
    .map((e): Row => ({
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
    }))
    .filter((row) => shown(row) && inCollection(row)),
)

// ---- selection -----------------------------------------------------------
// Row selection is keyed by row index, so it must be cleared whenever the rows change.
// Explicit type: inferring it from the template is circular (the template reads selectedIds).
interface TableHandle {
  tableApi?: { getSelectedRowModel(): { rows: { original: Row }[] } }
}
const table = useTemplateRef<TableHandle>('table')
const rowSelection = ref<Record<string, boolean>>({})
watch([bucketFilter, markFilter, showFilter, collectionFilter, search], () => (rowSelection.value = {}))
const selectedIds = computed<number[]>(() => {
  void rowSelection.value // re-evaluate when the selection changes
  return table.value?.tableApi?.getSelectedRowModel().rows.map((r) => r.original.appId) ?? []
})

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

async function markSelected(mark: Mark | null) {
  const ids = selectedIds.value
  if (ids.length === 0) return
  rowSelection.value = {}
  await setMark(ids, mark)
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

const kindLabel: Record<AppKind, string> = {
  game: 'Game',
  playtest: 'Playtest',
  'test-server': 'Test server',
  tool: 'Tool / server',
  demo: 'Demo',
  soundtrack: 'Soundtrack',
  application: 'Software',
  shortcut: 'Non-Steam',
  other: 'Other',
}

/** Kind (when it isn't a plain game), hidden and "not in library" as small badges. */
function steamBadges(row: Row) {
  const badges = []
  if (row.kind !== null && row.kind !== 'game') {
    badges.push(h(UBadge, { color: 'neutral', variant: 'outline', size: 'sm' }, () => kindLabel[row.kind ?? 'other']))
  }
  if (row.shared) badges.push(h(UBadge, { color: 'info', variant: 'subtle', size: 'sm', icon: 'i-lucide-users' }, () => 'Family shared'))
  if (row.hidden) badges.push(h(UBadge, { color: 'neutral', variant: 'subtle', size: 'sm', icon: 'i-lucide-eye-off' }, () => 'Hidden'))
  if (!row.inLibrary) badges.push(h(UBadge, { color: 'warning', variant: 'subtle', size: 'sm' }, () => 'Not in library'))
  return h('div', { class: 'flex flex-wrap gap-1' }, badges)
}

function collectionBadges(row: Row) {
  const visible = row.collections.slice(0, 3)
  const more = row.collections.length - visible.length
  return h('div', { class: 'flex flex-wrap gap-1' }, [
    ...visible.map((name) => h(UBadge, { color: 'primary', variant: 'soft', size: 'sm' }, () => name)),
    ...(more > 0 ? [h(UBadge, { color: 'neutral', variant: 'soft', size: 'sm' }, () => `+${more}`)] : []),
  ])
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

const columns: TableColumn<Row>[] = [
  {
    id: 'select',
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
    cell: ({ row }) => h('span', { class: 'font-medium' }, row.original.name),
  },
  {
    id: 'steam',
    header: 'Steam',
    cell: ({ row }) => steamBadges(row.original),
  },
  {
    id: 'collections',
    header: 'Collections',
    cell: ({ row }) => collectionBadges(row.original),
  },
  {
    accessorKey: 'playtimeMinutes',
    header: ({ column }) => sortButton(column, 'Playtime'),
    cell: ({ row }) => h('span', { class: 'tabular-nums' }, hours(row.original.playtimeMinutes)),
  },
  {
    accessorKey: 'lastPlayedAt',
    header: ({ column }) => sortButton(column, 'Last played'),
    sortUndefined: 'last',
    cell: ({ row }) => {
      const at = row.original.lastPlayedAt
      return h('span', { class: at === null ? 'text-muted' : '' }, at === null ? 'never' : dateFormat.format(at))
    },
  },
  {
    accessorKey: 'mark',
    header: 'Mark',
    cell: ({ row }) => {
      const mark = row.original.mark
      return mark === null ? '' : h(UBadge, { color: markBadge[mark].color, variant: 'subtle' }, () => markBadge[mark].label)
    },
  },
  {
    id: 'actions',
    header: '',
    meta: { class: { td: 'text-right' } },
    cell: ({ row }) =>
      h(UTooltip, { text: 'Open in Steam' }, () =>
        h(UButton, {
          color: 'neutral',
          variant: 'ghost',
          icon: 'i-lucide-external-link',
          'aria-label': `Open ${row.original.name} in Steam`,
          onClick: () => openGame(row.original),
        }),
      ),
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
        <span class="ml-auto text-muted">fetched {{ fetchedAgo }}</span>
        <UButton size="sm" variant="outline" color="neutral" icon="i-lucide-refresh-cw" :loading="refreshing" @click="refresh">
          Refresh
        </UButton>
        <span class="text-muted">{{ steamReadAgo ? `Steam read ${steamReadAgo}` : 'Steam not read yet' }}</span>
        <UTooltip text="Reads hidden status, collections and app types from the Steam client (needs debug mode, see Sync to Steam). Changes nothing.">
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
        <span class="text-sm text-muted">{{ rows.length }} shown</span>
        <div v-if="selectedIds.length > 0" class="ml-auto flex items-center gap-2">
          <span class="text-sm">{{ selectedIds.length }} selected</span>
          <UButton size="sm" color="success" variant="soft" icon="i-lucide-heart" @click="markSelected('keep')">Keep</UButton>
          <UButton size="sm" color="error" variant="soft" icon="i-lucide-ghost" @click="markSelected('junk')">Junk</UButton>
          <UButton size="sm" color="info" variant="soft" icon="i-lucide-gamepad-2" @click="markSelected('play-next')">Play next</UButton>
          <UButton size="sm" color="warning" variant="soft" icon="i-lucide-trophy" @click="markSelected('completed')">Completed</UButton>
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-eraser" @click="markSelected(null)">Clear</UButton>
        </div>
      </div>

      <UTable
        ref="table"
        v-model:row-selection="rowSelection"
        v-model:sorting="sorting"
        v-model:global-filter="search"
        :data="rows"
        :columns="columns"
        :loading="loading"
        sticky
        class="min-h-0 flex-1"
      />
    </template>
  </div>
</template>
