import type { ResolvedStatus } from '@backlog-exorcist/core'
import { errorMessage, inDesktopApp, steamSync } from '~/lib/services'

/**
 * The status group (ADR 0017): play statuses backed by Steam collections, opt-in. Module-level
 * state, shared by the library and the Collections page. Setting a status queues collection
 * changes, so the pending queue is reloaded afterwards.
 */
const statuses = ref<ResolvedStatus[] | null>(null)
let loaded: Promise<void> | null = null
let watcher: ReturnType<typeof effectScope> | null = null

/** One color per status, in group order; the recommended setup reads Playing, Play next, On hold, Completed, Dropped. */
const STATUS_COLORS = ['info', 'primary', 'warning', 'success', 'error'] as const
export type StatusColor = (typeof STATUS_COLORS)[number] | 'neutral'
/** Literal classes, so Tailwind sees them. */
const DOTS: Record<StatusColor, string> = { info: 'bg-info', primary: 'bg-primary', warning: 'bg-warning', success: 'bg-success', error: 'bg-error', neutral: 'bg-accented' }
/** The color of the status at this position in a group. */
export const colorAt = (i: number): StatusColor => STATUS_COLORS[i % STATUS_COLORS.length] ?? 'neutral'
export const dotClass = (color: StatusColor) => DOTS[color]

export function useStatusGroup() {
  const toast = useToast()
  const { reload } = usePendingChanges()

  async function load() {
    if (!inDesktopApp) return
    try {
      statuses.value = await steamSync.getStatusGroup()
    } catch (e) {
      toast.add({ title: 'Could not read the status group', description: errorMessage(e), color: 'error' })
    }
  }
  if (loaded === null) loaded = load()
  // One watcher for the whole app, not one per caller: whenever the library is reloaded (refresh, read from
  // Steam, applying the queue), statuses resolve again, so collections created on apply link right away.
  if (watcher === null) {
    watcher = effectScope(true)
    const { view } = useLibrary()
    watcher.run(() => watch(view, () => void load()))
  }

  /** Usable statuses: their collection exists or is queued. */
  const usable = computed(() => (statuses.value ?? []).filter((s) => s.state !== 'missing'))
  const colorOf = (key: string): StatusColor => {
    const i = (statuses.value ?? []).findIndex((s) => s.key === key)
    return i < 0 ? 'neutral' : colorAt(i)
  }
  const nameOf = (key: string) => statuses.value?.find((s) => s.key === key)?.name ?? key

  return {
    statuses: readonly(statuses),
    usable,
    colorOf,
    nameOf,
    /** Re-resolve after a read from Steam or queued collection edits (renames, creates). */
    reload: load,
    async setup(names: readonly string[]): Promise<boolean> {
      try {
        statuses.value = await steamSync.setupStatusGroup(names)
        await reload()
        return true
      } catch (e) {
        toast.add({ title: 'Could not set up the statuses', description: errorMessage(e), color: 'error' })
        return false
      }
    },
    async remove() {
      await steamSync.removeStatusGroup()
      statuses.value = null
    },
    /** Queues the changes that give these games exactly this status (null: none). */
    async setStatus(appIds: readonly number[], key: string | null): Promise<boolean> {
      try {
        await steamSync.setStatus(appIds, key)
        await reload()
        return true
      } catch (e) {
        toast.add({ title: 'Could not set the status', description: errorMessage(e), color: 'error' })
        return false
      }
    },
  }
}
