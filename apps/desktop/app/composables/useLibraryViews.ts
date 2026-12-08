import type { Mark, PlaytimeBucket } from '@backlog-exorcist/core'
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
  fixed('hidden', 'Hidden in Steam', 'i-lucide-eye-off', false, (r) => r.hidden),
  fixed('not-in-library', 'Not in Steam library', 'i-lucide-circle-off', false, (r) => !r.inLibrary),
  fixed('pending', 'With pending changes', 'i-lucide-clock', false, hasPendingChanges),
]

export type BucketFilter = PlaytimeBucket | 'all'
export type MarkFilter = Mark | 'unmarked' | 'all'
export type AchievementFilter = 'all' | 'perfect' | 'almost' | 'doable' | 'started' | 'not-started' | 'none'

export const BUCKET_ITEMS = [
  { label: 'Any playtime', value: 'all' },
  { label: 'Never played', value: 'never' },
  { label: 'Under 1 hour', value: 'under-1h' },
  { label: '1 hour or more', value: 'played' },
] satisfies { label: string; value: BucketFilter }[]

export const MARK_ITEMS = [
  { label: 'Any mark', value: 'all' },
  { label: 'Unmarked', value: 'unmarked' },
  { label: 'Keep', value: 'keep' },
  { label: 'Junk', value: 'junk' },
] satisfies { label: string; value: MarkFilter }[]

export const ACHIEVEMENT_ITEMS = [
  { label: 'Any achievements', value: 'all' },
  { label: '100%', value: 'perfect' },
  { label: 'Almost there (80%+)', value: 'almost' },
  { label: 'Started, none need others', value: 'doable' },
  { label: 'Started', value: 'started' },
  { label: 'Not started', value: 'not-started' },
  { label: 'No achievements', value: 'none' },
] satisfies { label: string; value: AchievementFilter }[]

const viewId = ref<ViewId>('triage')
const bucket = ref<BucketFilter>('all')
const mark = ref<MarkFilter>('all')
/** 'all', 'none' (games in no collection) or 'c:<name>'. Select items need non-empty values, and the prefix keeps names apart. */
const collection = ref('all')
/** Games must have all of these store tags. */
const tags = ref<string[]>([])
const achievements = ref<AchievementFilter>('all')

function achievementsMatch({ achievements: a }: Row, filter: AchievementFilter): boolean {
  const started = a !== null && !a.perfect && !a.private && (a.unlocked ?? 0) > 0
  switch (filter) {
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

/** Whether the row passes the filters (not the view). */
function filtersMatch(row: Row): boolean {
  if (bucket.value !== 'all' && row.bucket !== bucket.value) return false
  if (mark.value !== 'all' && (row.mark ?? 'unmarked') !== mark.value) return false
  if (collection.value === 'none' && row.collections.length > 0) return false
  if (collection.value.startsWith('c:') && !row.collections.includes(collection.value.slice(2))) return false
  if (!tags.value.every((t) => row.tags.includes(t))) return false
  return achievementsMatch(row, achievements.value)
}

const labelOf = <T extends string>(items: readonly { label: string; value: T }[], value: T) => items.find((i) => i.value === value)?.label ?? value

export function useLibraryViews() {
  const { usable } = useStatusGroup()
  /** The fixed views, then one per usable status. */
  const allViews = computed<View[]>(() => [
    ...VIEWS,
    ...usable.value.map((s) => ({ id: `status:${s.key}`, label: s.name, icon: 'i-lucide-circle-dot', main: false, status: s.key, test: (r: Row) => r.statuses.includes(s.key) })),
  ])
  const view = computed(() => allViews.value.find((v) => v.id === viewId.value) ?? TRIAGE)

  /** The active filters as removable chips. */
  const chips = computed(() => [
    ...(bucket.value === 'all' ? [] : [{ key: 'bucket', label: labelOf(BUCKET_ITEMS, bucket.value), clear: () => (bucket.value = 'all') }]),
    ...(mark.value === 'all' ? [] : [{ key: 'mark', label: `Mark: ${labelOf(MARK_ITEMS, mark.value)}`, clear: () => (mark.value = 'all') }]),
    ...(collection.value === 'all'
      ? []
      : [{ key: 'collection', label: collection.value === 'none' ? 'In no collection' : `In ${collection.value.slice(2)}`, clear: () => (collection.value = 'all') }]),
    ...tags.value.map((tag) => ({ key: `tag:${tag}`, label: `Tag: ${tag}`, clear: () => (tags.value = tags.value.filter((t) => t !== tag)) })),
    ...(achievements.value === 'all'
      ? []
      : [{ key: 'achievements', label: `Achievements: ${labelOf(ACHIEVEMENT_ITEMS, achievements.value)}`, clear: () => (achievements.value = 'all') }]),
  ])

  function resetFilters() {
    bucket.value = 'all'
    mark.value = 'all'
    collection.value = 'all'
    tags.value = []
    achievements.value = 'all'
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
    chips,
    resetFilters,
    /** Rows of the active view that pass the filters. */
    apply: (rows: readonly Row[]) => rows.filter((r) => view.value.test(r) && filtersMatch(r)),
    /** How many rows each view has, before filters. */
    countViews: (rows: readonly Row[]) => new Map(allViews.value.map((v) => [v.id, rows.filter(v.test).length])),
  }
}
