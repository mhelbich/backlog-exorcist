import { ACQUISITIONS, JUNK_BANDS, type Acquisition, type JunkBand, type Mark, type PlaytimeBucket } from '@backlog-exorcist/core'
import { hasPendingChanges, isAlmostPerfect, type Row } from '~/lib/library-row'

/**
 * Views (the tabs above the library) and filters (the popover). A view picks what the table is
 * about; filters narrow it down further. Module-level state: it survives switching pages.
 */

/** A fixed view's ID, or `status:<key>` for a status of the status group (ADR 0017). */
export type ViewId = string

export interface View {
  id: ViewId
  label: string
  icon: string
  /** Shown as a tab; the others are in the "More" menu, statuses in the "Status" menu. */
  main: boolean
  /** The status this view shows; null for the fixed views. */
  status: string | null
  test: (row: Row) => boolean
}

/** The default view, and the fallback for an unknown one (a removed status, say). */
const TRIAGE: View = { id: 'triage', label: 'To triage', icon: 'i-lucide-inbox', main: true, status: null, test: (r) => r.triage }

const fixed = (id: string, label: string, icon: string, main: boolean, test: (row: Row) => boolean): View => ({ id, label, icon, main, status: null, test })

export const VIEWS: readonly View[] = [
  TRIAGE,
  fixed('never', 'Never played', 'i-lucide-circle-dashed', true, (r) => r.triage && r.bucket === 'never'),
  fixed('almost', 'Almost 100%', 'i-lucide-medal', true, isAlmostPerfect),
  fixed('all', 'All apps', 'i-lucide-layers', true, () => true),
  fixed('keep', 'Keep', 'i-lucide-heart', false, (r) => r.mark === 'keep'),
  fixed('junk', 'Junk', 'i-lucide-ghost', false, (r) => r.mark === 'junk'),
  fixed('undecided', 'Not decided yet', 'i-lucide-circle-help', false, (r) => r.triage && r.mark === null),
  fixed('perfect', '100% achievements', 'i-lucide-award', false, (r) => r.achievements?.perfect === true),
  fixed('other-apps', 'Playtests, tools and more', 'i-lucide-wrench', false, (r) => !r.triage && r.inLibrary),
  fixed('shared', 'Family shared', 'i-lucide-users', false, (r) => r.shared),
  fixed('delisted', 'No longer in the store', 'i-lucide-store', false, (r) => r.triage && r.delisted),
  fixed('hidden', 'Hidden in Steam', 'i-lucide-eye-off', false, (r) => r.hidden),
  fixed('not-in-library', 'Not in Steam library', 'i-lucide-circle-off', false, (r) => !r.inLibrary),
  fixed('pending', 'With pending changes', 'i-lucide-clock', false, hasPendingChanges),
]

/**
 * Filters are lists: empty means any. Options of one filter combine with OR (never played or under
 * an hour), different filters with AND. Tags are the exception: a game needs all picked tags.
 */
export type BucketFilter = PlaytimeBucket
export type MarkFilter = Mark | 'unmarked'
export type AchievementFilter = 'perfect' | 'almost' | 'doable' | 'started' | 'not-started' | 'none'
export type ObtainedFilter = Acquisition | 'unknown'
export type StoreFilter = 'listed' | 'delisted'

/** How a game was obtained, as the library and the details name it. */
export const ACQUISITION_LABELS: Record<Acquisition, string> = {
  paid: 'Paid',
  claimed: 'Claimed free',
  'free-to-play': 'Free to play',
  family: 'Family Sharing',
  other: 'Other',
}
/** The Obtained column shows these, with the label and hint as a tooltip. */
export const ACQUISITION_ICONS: Record<Acquisition, string> = {
  paid: 'i-lucide-credit-card',
  claimed: 'i-lucide-gift',
  'free-to-play': 'i-lucide-gamepad-2',
  family: 'i-lucide-users',
  other: 'i-lucide-hourglass',
}
export const ACQUISITION_HINTS: Record<Acquisition, string> = {
  paid: 'A paid license: bought in the store, activated with a key or received as a gift. Steam doesn’t tell these apart.',
  claimed: 'A free license for a game that isn’t free to play: a giveaway or a claimed promotion.',
  'free-to-play': 'Free to play.',
  family: 'Borrowed through Family Sharing.',
  other: 'A free weekend or another license that isn’t yours to keep.',
}

export interface FilterItem<T extends string> {
  label: string
  value: T
}

export const OBTAINED_ITEMS: FilterItem<ObtainedFilter>[] = [
  ...ACQUISITIONS.map((a) => ({ label: ACQUISITION_LABELS[a], value: a })),
  { label: 'Not checked yet', value: 'unknown' },
]

export const BUCKET_ITEMS: FilterItem<BucketFilter>[] = [
  { label: 'Never played', value: 'never' },
  { label: 'Under 1 hour', value: 'under-1h' },
  { label: '1 hour or more', value: 'played' },
]

export const MARK_ITEMS: FilterItem<MarkFilter>[] = [
  { label: 'Unmarked', value: 'unmarked' },
  { label: 'Keep', value: 'keep' },
  { label: 'Junk', value: 'junk' },
]

export const ACHIEVEMENT_ITEMS: FilterItem<AchievementFilter>[] = [
  { label: '100%', value: 'perfect' },
  { label: 'Almost there (80%+)', value: 'almost' },
  { label: 'Started, none need others', value: 'doable' },
  { label: 'Started', value: 'started' },
  { label: 'Not started', value: 'not-started' },
  { label: 'No achievements', value: 'none' },
]

/** Junk likelihood (ADR 0018), as the filter and the details name it. */
export const JUNK_LABELS: Record<JunkBand, string> = { likely: 'Likely junk', maybe: 'Maybe junk', unlikely: 'Unlikely junk' }
export const JUNK_COLORS: Record<JunkBand, 'error' | 'warning' | 'neutral'> = { likely: 'error', maybe: 'warning', unlikely: 'neutral' }
export const JUNK_ITEMS: FilterItem<JunkBand>[] = JUNK_BANDS.map((b) => ({ label: { likely: 'Likely', maybe: 'Maybe', unlikely: 'Unlikely' }[b], value: b }))

export const STORE_ITEMS: FilterItem<StoreFilter>[] = [
  { label: 'In the store', value: 'listed' },
  { label: 'No longer in the store', value: 'delisted' },
]

const viewId = ref<ViewId>('triage')
const bucket = ref<BucketFilter[]>([])
const mark = ref<MarkFilter[]>([])
/** 'none' (games in no collection) or 'c:<name>'; the prefix keeps names apart from 'none'. */
const collection = ref<string[]>([])
/** Games must have all of these store tags. */
const tags = ref<string[]>([])
const achievements = ref<AchievementFilter[]>([])
const obtained = ref<ObtainedFilter[]>([])
const store = ref<StoreFilter[]>([])
/** Marked games and apps outside triage have no junk score, so they match no band. */
const junk = ref<JunkBand[]>([])

function achievementsMatch({ achievements: a }: Row, filter: AchievementFilter): boolean {
  const started = a !== null && !a.perfect && !a.private && (a.unlocked ?? 0) > 0
  switch (filter) {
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

/** Any of the picked values matches; nothing picked matches everything. */
const anyOf = <T>(picked: readonly T[], test: (value: T) => boolean) => picked.length === 0 || picked.some(test)

/** Whether the row passes the filters (not the view). */
function filtersMatch(row: Row): boolean {
  return (
    anyOf(bucket.value, (b) => row.bucket === b) &&
    anyOf(mark.value, (m) => (row.mark ?? 'unmarked') === m) &&
    anyOf(collection.value, (c) => (c === 'none' ? row.collections.length === 0 : row.collections.includes(c.slice(2)))) &&
    tags.value.every((t) => row.tags.includes(t)) &&
    anyOf(obtained.value, (o) => (row.acquisition ?? 'unknown') === o) &&
    anyOf(store.value, (s) => row.delisted === (s === 'delisted')) &&
    anyOf(junk.value, (b) => row.junk?.band === b) &&
    anyOf(achievements.value, (f) => achievementsMatch(row, f))
  )
}

const labelOf = <T extends string>(items: readonly FilterItem<T>[], value: T) => items.find((i) => i.value === value)?.label ?? value
const collectionLabel = (value: string) => (value === 'none' ? 'In no collection' : value.slice(2))

export function useLibraryViews() {
  const { usable } = useStatusGroup()
  /** The fixed views, then one per usable status. */
  const allViews = computed<View[]>(() => [
    ...VIEWS,
    ...usable.value.map((s) => ({ id: `status:${s.key}`, label: s.name, icon: 'i-lucide-circle-dot', main: false, status: s.key, test: (r: Row) => r.statuses.includes(s.key) })),
  ])
  const view = computed(() => allViews.value.find((v) => v.id === viewId.value) ?? TRIAGE)

  /** The active filters as removable chips. */
  /** One chip per filter, its picked values joined with "or" (they are alternatives); one per tag (all are needed). */
  const group = <T extends string>(key: string, title: string, picked: readonly T[], label: (value: T) => string, clear: () => void) =>
    picked.length === 0 ? [] : [{ key, label: `${title}: ${picked.map(label).join(' or ')}`, clear }]
  const chips = computed(() => [
    ...group('bucket', 'Playtime', bucket.value, (v) => labelOf(BUCKET_ITEMS, v), () => (bucket.value = [])),
    ...group('mark', 'Mark', mark.value, (v) => labelOf(MARK_ITEMS, v), () => (mark.value = [])),
    ...group('collection', 'Collection', collection.value, collectionLabel, () => (collection.value = [])),
    ...tags.value.map((tag) => ({ key: `tag:${tag}`, label: `Tag: ${tag}`, clear: () => (tags.value = tags.value.filter((t) => t !== tag)) })),
    ...group('achievements', 'Achievements', achievements.value, (v) => labelOf(ACHIEVEMENT_ITEMS, v), () => (achievements.value = [])),
    ...group('obtained', 'Obtained', obtained.value, (v) => labelOf(OBTAINED_ITEMS, v), () => (obtained.value = [])),
    ...group('store', 'Store', store.value, (v) => labelOf(STORE_ITEMS, v), () => (store.value = [])),
    ...group('junk', 'Junk likelihood', junk.value, (v) => labelOf(JUNK_ITEMS, v), () => (junk.value = [])),
  ])

  function resetFilters() {
    bucket.value = []
    mark.value = []
    collection.value = []
    tags.value = []
    achievements.value = []
    obtained.value = []
    store.value = []
    junk.value = []
  }

  return {
    viewId,
    allViews,
    view,
    bucket,
    mark,
    collection,
    tags,
    achievements,
    obtained,
    store,
    junk,
    chips,
    resetFilters,
    /** Rows of the active view that pass the filters. */
    apply: (rows: readonly Row[]) => rows.filter((r) => view.value.test(r) && filtersMatch(r)),
    /** How many rows each view has, before filters. */
    countViews: (rows: readonly Row[]) => new Map(allViews.value.map((v) => [v.id, rows.filter(v.test).length])),
  }
}
