import type { SteamClientState, SteamClientStatus } from '../domain/steam-client.ts'
import type { LibraryService } from '../library/service.ts'
import { NoProfileError } from '../library/service.ts'
import type { KeyValueStorage, SteamClientBridge } from '../ports.ts'
import {
  loadPendingChanges,
  mergeChanges,
  normalizeChange,
  savePendingChanges,
  shownInSnapshot,
  withoutChanges,
  type PendingChange,
} from './changes.ts'
import {
  discardEdits,
  judgeEdit,
  loadEdits,
  queueEdit,
  retargetChanges,
  saveEdits,
  withoutEdits,
  type CollectionEdit,
} from './edits.ts'
import { changeCount, judgeChange, planChanges, plannedChanges, verifyEdits, verifySync, type SyncFailure, type SyncPlan } from './plan.ts'
import { InvalidSyncRuleError } from './rules.ts'
import {
  deleteStatusGroup,
  linkedGroup,
  loadStatusGroup,
  newStatusGroup,
  resolveStatuses,
  saveStatusGroup,
  statusChanges,
  type ResolvedStatus,
} from './status.ts'
import {
  changesFromAutomations,
  isComplete,
  loadAutomations,
  resetAutomations,
  saveAutomations,
  type Automation,
} from './automations.ts'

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
  /** Collection edits Steam didn't take. They stay queued. */
  readonly editFailures: readonly CollectionEdit[]
}

/** Both queues: game changes and collection edits. */
export interface PendingState {
  readonly changes: PendingChange[]
  readonly edits: CollectionEdit[]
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
 * client state, applied in a batch and read back. Automations only add to the queue.
 */
export function createSteamSyncService({ bridge, library, storage }: SteamSyncDeps) {
  async function entriesByApp() {
    const view = await library.getLibrary()
    return new Map((view?.entries ?? []).map((e) => [e.game.appId, e]))
  }

  /**
   * Merges, then drops what the stored snapshot already shows, so the queue holds real edits only.
   * Changes for a collection with a queued rename go to its new name; for one queued for deletion they're dropped.
   */
  async function queue(changes: readonly PendingChange[]): Promise<PendingChange[]> {
    const incoming = retargetChanges(changes.map(normalizeChange), await loadEdits(storage))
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
    const plan = planChanges(await loadPendingChanges(storage), state, (id) => names.get(id) ?? `App ${id}`, await loadEdits(storage))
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

    /** The user's automations; the presets (or their old rules per mark) until they save their own. */
    getAutomations: () => loadAutomations(storage),
    /** Validates and stores them; throws InvalidSyncRuleError for unusable input. */
    saveAutomations: (automations: readonly Automation[]) => saveAutomations(storage, automations),
    resetAutomations: () => resetAutomations(storage),

    pending: () => loadPendingChanges(storage),
    /** Queues edits; throws InvalidSyncRuleError for a bad collection name. Nothing is written to Steam. */
    queue,
    async discard(changes: readonly PendingChange[]): Promise<PendingChange[]> {
      const next = withoutChanges(await loadPendingChanges(storage), changes)
      await savePendingChanges(storage, next)
      return next
    },
    edits: () => loadEdits(storage),

    /** Queues a collection edit; queued game changes for that collection follow it (see queueEdit). */
    async queueEdit(edit: CollectionEdit): Promise<PendingState> {
      const next = queueEdit({ changes: await loadPendingChanges(storage), edits: await loadEdits(storage) }, edit)
      await savePendingChanges(storage, next.changes)
      await saveEdits(storage, next.edits)
      return next
    },

    async discardEdits(edits: readonly CollectionEdit[]): Promise<PendingState> {
      const next = discardEdits({ changes: await loadPendingChanges(storage), edits: await loadEdits(storage) }, edits)
      await savePendingChanges(storage, next.changes)
      await saveEdits(storage, next.edits)
      return next
    },

    /**
     * The status group with current names and states (ADR 0017); null when it isn't set up. Stores
     * collection IDs it finds for statuses that only had a name (created since, or made in Steam).
     */
    async getStatusGroup(): Promise<ResolvedStatus[] | null> {
      const group = await loadStatusGroup(storage)
      if (group === null) return null
      const resolved = resolveStatuses(group, (await library.getLibrary())?.collections ?? [], await loadEdits(storage))
      const linked = linkedGroup(group, resolved)
      if (linked) await saveStatusGroup(storage, linked)
      return resolved
    },

    /**
     * Sets up the status group with these names. Existing writable collections with a name are used;
     * the others are queued to be created on apply. Throws InvalidSyncRuleError for unusable names.
     */
    async setupStatusGroup(names: readonly string[]): Promise<ResolvedStatus[]> {
      const view = await library.getLibrary()
      const { group, creates } = newStatusGroup(names, view?.collections ?? [])
      let state: PendingState = { changes: await loadPendingChanges(storage), edits: await loadEdits(storage) }
      for (const edit of creates) state = queueEdit(state, edit)
      await savePendingChanges(storage, state.changes)
      await saveEdits(storage, state.edits)
      await saveStatusGroup(storage, group)
      return resolveStatuses(group, view?.collections ?? [], state.edits)
    },

    /** Forgets the status group; its collections stay in Steam, with their games. */
    removeStatusGroup: () => deleteStatusGroup(storage),

    /**
     * Queues the changes that give these games exactly this status (null: none): into its collection,
     * out of the group's others. Returns the queue.
     */
    async setStatus(appIds: readonly number[], target: string | null): Promise<PendingChange[]> {
      const group = await loadStatusGroup(storage)
      if (group === null) throw new InvalidSyncRuleError('No status group is set up.')
      const view = await library.getLibrary()
      const pending = await loadPendingChanges(storage)
      const statuses = resolveStatuses(group, view?.collections ?? [], await loadEdits(storage))
      if (target !== null && !statuses.some((s) => s.key === target && s.state !== 'missing')) {
        throw new InvalidSyncRuleError('That status has no collection in Steam anymore.')
      }
      const entries = new Map((view?.entries ?? []).map((e) => [e.game.appId, e]))
      const changes = appIds.flatMap((appId) => {
        const mine = pending.filter((c): c is Extract<PendingChange, { kind: 'collection' }> => c.kind === 'collection' && c.appId === appId)
        const membership = {
          collections: entries.get(appId)?.steam?.collections ?? [],
          pendingAdd: mine.filter((c) => c.member).map((c) => c.collection),
          pendingRemove: mine.filter((c) => !c.member).map((c) => c.collection),
        }
        return statusChanges(appId, membership, statuses, target)
      })
      return queue(changes)
    },

    async clearPending(): Promise<void> {
      await saveEdits(storage, [])
      await savePendingChanges(storage, [])
    },

    /**
     * Queues what the given automations ask for, or every enabled one when `ids` is left out.
     * Incomplete automations are skipped. Returns the queue and how many changes it gained.
     * Nothing is written to Steam.
     */
    async runAutomations(ids?: readonly string[]): Promise<{ pending: PendingChange[]; added: number }> {
      const view = await library.getLibrary()
      if (view === null) throw new NoProfileError()
      const all = await loadAutomations(storage)
      const chosen = all.filter((a) => isComplete(a) && (ids === undefined ? a.enabled : ids.includes(a.id)))
      const before = await loadPendingChanges(storage)
      const pending = await queue(changesFromAutomations(view.entries, chosen))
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
      // Creates and renames first, so game changes find their collections; deletes last.
      for (const edit of plan.edits) {
        if (edit.kind === 'create') await bridge.createCollection(edit.name)
        else if (edit.kind === 'rename') await bridge.renameCollection(edit.id, edit.to)
      }
      if (plan.hide.length > 0) await bridge.setHidden(ids(plan.hide), true)
      if (plan.unhide.length > 0) await bridge.setHidden(ids(plan.unhide), false)
      for (const c of plan.collections) {
        if (c.add.length > 0) await bridge.addToCollection(c.name, ids(c.add))
        if (c.remove.length > 0) await bridge.removeFromCollection(c.name, ids(c.remove))
      }
      for (const edit of plan.edits) {
        if (edit.kind === 'delete') await bridge.deleteCollection(edit.id)
      }

      const { state } = await library.readFromSteam()
      const failures = verifySync(plan, state)
      const editFailures = verifyEdits(plan, state)
      const landed = plannedChanges(plan).filter((c) => judgeChange(c, state) === 'done')
      const landedEdits = plan.edits.filter((e) => judgeEdit(e, state.collections) === 'done')
      await savePendingChanges(storage, withoutChanges(await loadPendingChanges(storage), [...plan.done, ...landed]))
      await saveEdits(storage, withoutEdits(await loadEdits(storage), [...plan.doneEdits, ...landedEdits]))
      return { applied: landed.length + landedEdits.length, failures, editFailures }
    },
  }
}

export type SteamSyncService = ReturnType<typeof createSteamSyncService>
