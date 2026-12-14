import { changeKey, type ChangeOrigin, type CollectionEdit, type PendingChange, type PendingItem, type RuleException, type SteamClientStatus } from '@backlog-exorcist/core'
import { errorMessage, inDesktopApp, steamSync } from '~/lib/services'

/** What the pending list will change for one app, for badges in the library. */
export interface PendingForApp {
  /** true: will be hidden, false: will be unhidden, null: visibility unchanged. */
  hidden: boolean | null
  add: string[]
  remove: string[]
}

// Module-level state, shared by the sidebar, the library, the outbox and the Organize page.
const items = ref<PendingItem[]>([])
const edits = ref<CollectionEdit[]>([])
/** Rule changes the user discarded (ADR 0023); they change with every discard, so they're read with the list. */
const exceptions = ref<RuleException[]>([])
/** Whether the outbox panel is open (ADR 0024). */
const outboxOpen = ref(false)
/** The Steam client's connection as last checked; null before the first check. */
const steamStatus = ref<SteamClientStatus | null>(null)
let loaded: Promise<void> | null = null
let watching = false

type Toast = ReturnType<typeof useToast>
interface All {
  items: PendingItem[]
  edits: CollectionEdit[]
  exceptions: RuleException[]
}

async function readAll(): Promise<All> {
  const [pending, collectionEdits, excepted] = await Promise.all([steamSync.pending(), steamSync.edits(), steamSync.ruleExceptions()])
  return { items: pending, edits: collectionEdits, exceptions: excepted }
}

/**
 * Runs a pending-list operation, then reads the whole list again: rule changes are computed, so the
 * result of a single operation isn't the full picture. A failure becomes a toast.
 */
async function run(toast: Toast, task: () => Promise<unknown>): Promise<boolean> {
  try {
    await task()
    const all = await readAll()
    items.value = all.items
    edits.value = all.edits
    exceptions.value = all.exceptions
    return true
  } catch (e) {
    toast.add({ title: 'Could not change the pending changes', description: errorMessage(e), color: 'error' })
    return false
  }
}

export function usePendingChanges() {
  // Taken during setup: composables can't be called from inside later callbacks.
  const toast = useToast()
  const { view } = useLibrary()
  if (inDesktopApp && loaded === null) {
    loaded = run(toast, () => Promise.resolve()).then(() => undefined)
    void steamSync.status().then((s) => (steamStatus.value = s), () => undefined)
  }
  // Rule changes follow marks and the last Steam read, so every new library view refreshes the list.
  if (inDesktopApp && !watching) {
    watching = true
    watch(view, () => void run(toast, () => Promise.resolve()))
  }

  const pending = computed(() => items.value.map((i) => i.change))
  const origins = computed(() => new Map(items.value.map((i) => [changeKey(i.change), i.origin])))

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
    items: readonly(items),
    pending,
    edits: readonly(edits),
    exceptions: readonly(exceptions),
    /** Game changes plus collection edits, for the sidebar badge. */
    count: computed(() => items.value.length + edits.value.length),
    byApp,
    /** Where a pending change comes from; changes outside the list count as yours. */
    originOf: (change: PendingChange): ChangeOrigin => origins.value.get(changeKey(change)) ?? { kind: 'you' },
    outboxOpen,
    openOutbox: () => (outboxOpen.value = true),
    steamStatus,
    /** Resolves once the pending list was loaded. */
    ready: () => loaded ?? Promise.resolve(),
    /** Re-reads the list, e.g. after applying or a changed rule. */
    reload: () => run(toast, () => Promise.resolve()),
    /** Queues edits. Nothing is written to Steam until they are applied in the outbox. */
    queue: (changes: readonly PendingChange[]) => run(toast, () => steamSync.queue(changes)),
    /** Discards changes; a rule's change becomes an exception for that game (ADR 0023). */
    discard: (changes: readonly PendingChange[]) => run(toast, () => steamSync.discard(changes)),
    /** Queues a collection edit; queued game changes for that collection follow it. */
    queueEdit: (edit: CollectionEdit) => run(toast, () => steamSync.queueEdit(edit)),
    discardEdits: (discarded: readonly CollectionEdit[]) => run(toast, () => steamSync.discardEdits(discarded)),
    clear: () => run(toast, () => steamSync.clearPending()),
  }
}
