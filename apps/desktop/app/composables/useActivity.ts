import { diagnosticsReport, type ActivityEntry } from '@backlog-exorcist/core'
import { activityLog, appVersion, inDesktopApp } from '~/lib/services'

/**
 * The activity (what the app did and when) and the bug report block built from it. Read when the
 * Activity page or a game's details ask; writes happen in core as things happen.
 */
const entries = ref<ActivityEntry[]>([])

export function useActivity() {
  const { view } = useLibrary()
  const { steamStatus, count } = usePendingChanges()
  const { rules } = useRules()
  const { statuses } = useStatusGroup()

  async function load(): Promise<ActivityEntry[]> {
    if (inDesktopApp) entries.value = await activityLog.list().catch(() => entries.value)
    return entries.value
  }

  return {
    entries: readonly(entries),
    load,
    async clear(): Promise<void> {
      await activityLog.clear()
      entries.value = []
    },
    /** The scrubbed diagnostics block for a GitHub issue (no key, URLs, SteamIDs or user names). */
    async report(): Promise<string> {
      const activity = await load()
      const status = steamStatus.value
      return diagnosticsReport({
        version: appVersion,
        platform: navigator.userAgent,
        steam: status === null ? 'not checked' : status.kind === 'api-changed' ? `api-changed (missing: ${status.missing.join(', ')})` : status.kind,
        games: view.value?.entries.length ?? 0,
        marked: view.value?.entries.filter((e) => e.mark !== null).length ?? 0,
        pending: count.value,
        rules: rules.value?.length ?? 0,
        statusGroup: statuses.value !== null,
        activity: [...activity],
        now: new Date(),
      })
    },
  }
}
