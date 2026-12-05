import type { PendingChange } from '@backlog-exorcist/core'
import { errorMessage, inDesktopApp, steamSync } from '~/lib/services'

/** What the queue will change for one app, for badges in the library. */
export interface PendingForApp {
  /** true: will be hidden, false: will be unhidden, null: visibility unchanged. */
  hidden: boolean | null
  add: string[]
  remove: string[]
}

// Module-level state, shared by the header badge, the library and the Steam page.
const pending = ref<PendingChange[]>([])
let loaded: Promise<void> | null = null

type Toast = ReturnType<typeof useToast>

async function run(toast: Toast, task: () => Promise<PendingChange[]>): Promise<boolean> {
  try {
    pending.value = await task()
    return true
  } catch (e) {
    toast.add({ title: 'Could not change the pending changes', description: errorMessage(e), color: 'error' })
    return false
  }
}

export function usePendingChanges() {
  // Taken during setup: composables can't be called from inside later callbacks.
  const toast = useToast()
  if (inDesktopApp && loaded === null) {
    loaded = run(toast, () => steamSync.pending()).then(() => undefined)
  }

  const byApp = computed(() => {
    const map = new Map<number, PendingForApp>()
    for (const change of pending.value) {
      const entry = map.get(change.appId) ?? { hidden: null, add: [], remove: [] }
      if (change.kind === 'hidden') entry.hidden = change.hidden
      else (change.member ? entry.add : entry.remove).push(change.collection)
      map.set(change.appId, entry)
    }
    return map
  })

  return {
    pending: readonly(pending),
    byApp,
    /** Resolves once the stored queue was loaded. */
    ready: () => loaded ?? Promise.resolve(),
    /** Re-reads the queue, e.g. after applying. */
    reload: () => run(toast, () => steamSync.pending()),
    /** Queues edits. Nothing is written to Steam until they are applied on the Steam page. */
    queue: (changes: readonly PendingChange[]) => run(toast, () => steamSync.queue(changes)),
    discard: (changes: readonly PendingChange[]) => run(toast, () => steamSync.discard(changes)),
    clear: () =>
      run(toast, async () => {
        await steamSync.clearPending()
        return []
      }),
    /** Queues what the given automations (or every enabled one) ask for; returns how many changes were added. */
    runAutomations: async (ids?: readonly string[]): Promise<number | null> => {
      let added: number | null = null
      await run(toast, async () => {
        const result = await steamSync.runAutomations(ids)
        added = result.added
        return result.pending
      })
      return added
    },
  }
}
