import type { SteamClientState, SteamClientStatus } from '../domain/steam-client.ts'
import type { LibraryService } from '../library/service.ts'
import { NoProfileError } from '../library/service.ts'
import type { KeyValueStorage, SteamClientBridge } from '../ports.ts'
import {
  changesFromMarks,
  loadPendingChanges,
  mergeChanges,
  normalizeChange,
  savePendingChanges,
  shownInSnapshot,
  withoutChanges,
  type PendingChange,
} from './changes.ts'
import { changeCount, judgeChange, planChanges, plannedChanges, verifySync, type SyncFailure, type SyncPlan } from './plan.ts'
import { loadSyncRules, resetSyncRules, saveSyncRules, type SyncRules } from './rules.ts'

export interface SyncPreview {
  readonly plan: SyncPlan
  /** How many writes applying the plan takes. */
  readonly changes: number
  /** The client state the plan was made from. */
  readonly state: SteamClientState
}

export interface SyncResult {
  readonly applied: number
  /** Changes Steam didn't take, found by reading the state back. They stay queued. */
  readonly failures: readonly SyncFailure[]
}

export interface SteamSyncDeps {
  readonly bridge: SteamClientBridge
  /** readFromSteam keeps the library's client snapshot fresh with every preview and apply. */
  readonly library: Pick<LibraryService, 'getLibrary' | 'readFromSteam'>
  /** Where the pending changes and the mark rules are kept. */
  readonly storage: KeyValueStorage
}

/**
 * Pending changes to Steam's organization (ADR 0012): queued in the app, reviewed against fresh
 * client state, applied in a batch and read back. The mark rules only add to the queue.
 */
export function createSteamSyncService({ bridge, library, storage }: SteamSyncDeps) {
  async function entriesByApp() {
    const view = await library.getLibrary()
    return new Map((view?.entries ?? []).map((e) => [e.game.appId, e]))
  }

  /** Merges, then drops what the stored snapshot already shows, so the queue holds real edits only. */
  async function queue(changes: readonly PendingChange[]): Promise<PendingChange[]> {
    const incoming = changes.map(normalizeChange)
    const entries = await entriesByApp()
    const merged = mergeChanges(await loadPendingChanges(storage), incoming)
    const next = merged.filter((c) => !shownInSnapshot(c, entries.get(c.appId)))
    await savePendingChanges(storage, next)
    return next
  }

  async function preview(): Promise<SyncPreview> {
    const view = await library.getLibrary()
    if (view === null) throw new NoProfileError()
    const { state } = await library.readFromSteam()
    const names = new Map([...state.apps.map((a) => [a.appId, a.name] as const), ...view.entries.map((e) => [e.game.appId, e.game.name] as const)])
    const plan = planChanges(await loadPendingChanges(storage), state, (id) => names.get(id) ?? `App ${id}`)
    return { plan, changes: changeCount(plan), state }
  }

  return {
    status: () => bridge.status(),

    /**
     * Restarts Steam in debug mode or normally. In debug mode it then asks for the status until the
     * client is ready (its stores load a little after the devtools come up) or the attempts run out,
     * and returns the last status. `wait` is the pause between attempts.
     */
    async restartSteam(
      debug: boolean,
      { attempts = 30, wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) } = {},
    ): Promise<SteamClientStatus> {
      await bridge.restart(debug)
      let status = await bridge.status()
      for (let i = 1; debug && status.kind !== 'ready' && i < attempts; i++) {
        await wait(1000)
        status = await bridge.status()
      }
      return status
    },

    getRules: () => loadSyncRules(storage),
    /** Validates and stores the rules; throws InvalidSyncRuleError for unusable input. */
    saveRules: (rules: SyncRules) => saveSyncRules(storage, rules),
    resetRules: () => resetSyncRules(storage),

    pending: () => loadPendingChanges(storage),
    /** Queues edits; throws InvalidSyncRuleError for a bad collection name. Nothing is written to Steam. */
    queue,
    async discard(changes: readonly PendingChange[]): Promise<PendingChange[]> {
      const next = withoutChanges(await loadPendingChanges(storage), changes)
      await savePendingChanges(storage, next)
      return next
    },
    async clearPending(): Promise<void> {
      await savePendingChanges(storage, [])
    },

    /** Queues what the mark rules ask for. Returns the queue and how many changes it gained. */
    async queueFromMarks(): Promise<{ pending: PendingChange[]; added: number }> {
      const view = await library.getLibrary()
      if (view === null) throw new NoProfileError()
      const before = await loadPendingChanges(storage)
      const pending = await queue(changesFromMarks(view.entries, await loadSyncRules(storage)))
      return { pending, added: withoutChanges(pending, before).length }
    },

    /** Reads Steam (and refreshes the stored snapshot), then diffs the queue against it. Writes nothing. */
    preview,

    /**
     * Applies exactly the previewed plan, reads Steam back and checks it. Applied and already-done
     * changes leave the queue; failed and skipped ones stay.
     */
    async apply(plan: SyncPlan): Promise<SyncResult> {
      const ids = (games: readonly { appId: number }[]) => games.map((g) => g.appId)
      if (plan.hide.length > 0) await bridge.setHidden(ids(plan.hide), true)
      if (plan.unhide.length > 0) await bridge.setHidden(ids(plan.unhide), false)
      for (const c of plan.collections) {
        if (c.add.length > 0) await bridge.addToCollection(c.name, ids(c.add))
        if (c.remove.length > 0) await bridge.removeFromCollection(c.name, ids(c.remove))
      }

      const { state } = await library.readFromSteam()
      const failures = verifySync(plan, state)
      const landed = plannedChanges(plan).filter((c) => judgeChange(c, state) === 'done')
      await savePendingChanges(storage, withoutChanges(await loadPendingChanges(storage), [...plan.done, ...landed]))
      return { applied: landed.length, failures }
    },
  }
}

export type SteamSyncService = ReturnType<typeof createSteamSyncService>
