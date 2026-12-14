import { noActivity, type ActivityLog, type AppliedChange } from '../activity/log.ts'
import type { SteamClientState, SteamClientStatus } from '../domain/steam-client.ts'
import type { LibraryService } from '../library/service.ts'
import { NoProfileError } from '../library/service.ts'
import type { KeyValueStorage, SteamClientBridge } from '../ports.ts'
import {
  changeKey,
  loadPendingChanges,
  mergeChanges,
  normalizeChange,
  savePendingChanges,
  shownInSnapshot,
  withoutChanges,
  type PendingChange,
} from './changes.ts'
import {
  describeEdit,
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
import { loadAutomations, resetAutomations, saveAutomations, type Automation } from './automations.ts'
import {
  exceptFor,
  liveExceptions,
  loadRuleExceptions,
  matchingRuleChanges,
  ruleChanges,
  saveRuleExceptions,
  storedItems,
  type ChangeOrigin,
  type PendingItem,
  type RuleException,
} from './pending.ts'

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
  /** Where applies and rule and status edits are recorded for the Activity page; nowhere by default. */
  readonly activity?: ActivityLog
}

/**
 * Pending changes to Steam's organization (ADR 0012): queued in the app, reviewed against fresh
 * client state, applied in a batch and read back. Rules (automations) apply continuously: what
 * they ask for is computed on every read, next to the stored queue (ADR 0023).
 */
export function createSteamSyncService({ bridge, library, storage, activity = noActivity }: SteamSyncDeps) {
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

  /**
   * The stored queue, the rule changes and the exceptions that still apply, as of the current
   * library. Exceptions for games that no longer match their rule are dropped here.
   */
  async function current() {
    const [view, stored, rules, storedExceptions, edits] = await Promise.all([
      library.getLibrary(),
      loadPendingChanges(storage),
      loadAutomations(storage),
      loadRuleExceptions(storage),
      loadEdits(storage),
    ])
    const entries = view?.entries ?? []
    const exceptions = liveExceptions(storedExceptions, entries, rules)
    if (exceptions.length !== storedExceptions.length) await saveRuleExceptions(storage, exceptions)
    // Rule changes for a collection with a queued rename follow it, like queued changes do.
    const fromRules = ruleChanges(entries, rules, stored, exceptions)
      .map((r) => ({ ...r, change: retargetChanges([r.change], edits)[0] }))
      .filter((r): r is typeof r & { change: PendingChange } => r.change !== undefined)
    return { view, stored, edits, exceptions, fromRules }
  }

  async function pending(): Promise<PendingItem[]> {
    const { view, stored, edits, fromRules } = await current()
    const group = await loadStatusGroup(storage)
    const statusNames = group === null ? [] : resolveStatuses(group, view?.collections ?? [], edits).map((s) => s.name)
    return [...storedItems(stored, statusNames), ...fromRules.map(({ change, ruleId }): PendingItem => ({ change, origin: { kind: 'rule', ruleId } }))]
  }

  async function preview(): Promise<SyncPreview> {
    if ((await library.getLibrary()) === null) throw new NoProfileError()
    const { state } = await library.readFromSteam({ record: false })
    // After the read: rule changes Steam already shows are no longer asked for.
    const { view, stored, edits, fromRules } = await current()
    const names = new Map([...state.apps.map((a) => [a.appId, a.name] as const), ...(view?.entries ?? []).map((e) => [e.game.appId, e.game.name] as const)])
    const plan = planChanges([...stored, ...fromRules.map((r) => r.change)], state, (id) => names.get(id) ?? `App ${id}`, edits)
    return { plan, changes: changeCount(plan), state }
  }

  const service = {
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
    /**
     * Validates and stores them; throws InvalidSyncRuleError for unusable input, and for a rule that
     * removes games from a status collection: the status group moves games between those (ADR 0025).
     */
    async saveAutomations(automations: readonly Automation[]): Promise<Automation[]> {
      const group = await loadStatusGroup(storage)
      if (group !== null) {
        const view = await library.getLibrary()
        const statusNames = resolveStatuses(group, view?.collections ?? [], await loadEdits(storage)).map((s) => s.name)
        const clash = automations.find((a) => a.removeFrom !== null && statusNames.includes(a.removeFrom.trim()))
        if (clash?.removeFrom) throw new InvalidSyncRuleError(`"${clash.removeFrom.trim()}" is a play status: set statuses instead of removing games from it with a rule.`)
      }
      const saved = await saveAutomations(storage, automations)
      await activity.record({ kind: 'rules', count: saved.length })
      return saved
    },
    async resetAutomations(): Promise<Automation[]> {
      const reset = await resetAutomations(storage)
      await activity.record({ kind: 'rules', count: reset.length })
      return reset
    },

    /** Everything waiting for Steam, with where it comes from: the stored queue and the rules' changes. */
    pending,
    /** Queues edits; throws InvalidSyncRuleError for a bad collection name. Nothing is written to Steam. */
    queue,
    /**
     * Discards these changes: queued ones leave the queue; a rule's change becomes an exception that
     * keeps it out while the game still matches the rule. Returns the pending list.
     */
    async discard(changes: readonly PendingChange[]): Promise<PendingItem[]> {
      const { stored, exceptions, fromRules } = await current()
      await savePendingChanges(storage, withoutChanges(stored, changes))
      await saveRuleExceptions(storage, exceptFor(exceptions, matchingRuleChanges(changes, fromRules)))
      return pending()
    },
    /** The exceptions that still apply, for the rules on the Organize page. */
    ruleExceptions: async (): Promise<RuleException[]> => (await current()).exceptions,
    /** Lets a rule ask again for every game it matches. */
    async clearRuleExceptions(ruleId: string): Promise<void> {
      const { exceptions } = await current()
      await saveRuleExceptions(storage, exceptions.filter((x) => x.ruleId !== ruleId))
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
      await activity.record({ kind: 'status-group', names: [...names] })
      return resolveStatuses(group, view?.collections ?? [], state.edits)
    },

    /** Forgets the status group; its collections stay in Steam, with their games. */
    async removeStatusGroup(): Promise<void> {
      await deleteStatusGroup(storage)
      await activity.record({ kind: 'status-group', names: null })
    },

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

    /** Discards everything pending: the queue, collection edits, and the rules' changes as exceptions. */
    async clearPending(): Promise<void> {
      const { exceptions, fromRules } = await current()
      await saveRuleExceptions(storage, exceptFor(exceptions, fromRules))
      await saveEdits(storage, [])
      await savePendingChanges(storage, [])
    },

    /** Reads Steam (and refreshes the stored snapshot), then diffs the queue against it. Writes nothing. */
    preview,

    /**
     * Applies exactly the previewed plan, reads Steam back and checks it. Applied and already-done
     * changes leave the queue; failed and skipped ones stay.
     */
    async apply(plan: SyncPlan): Promise<SyncResult> {
      // Where each change came from, for the activity: read before anything changes.
      const origins = new Map((await pending()).map((i) => [changeKey(i.change), i.origin]))
      try {
        return await applyPlan(plan, origins)
      } catch (e) {
        await activity.record({ kind: 'error', area: 'apply', message: e instanceof Error ? e.message : typeof e === 'string' ? e : 'Applying failed.' })
        throw e
      }
    },
  }

  /** Writes the plan to Steam, reads it back, updates the queues and records it in the activity. */
  async function applyPlan(plan: SyncPlan, origins: ReadonlyMap<string, ChangeOrigin>): Promise<SyncResult> {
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

    const { state } = await library.readFromSteam({ record: false })
    const failures = verifySync(plan, state)
    const editFailures = verifyEdits(plan, state)
    const landed = plannedChanges(plan).filter((c) => judgeChange(c, state) === 'done')
    const landedEdits = plan.edits.filter((e) => judgeEdit(e, state.collections) === 'done')
    await savePendingChanges(storage, withoutChanges(await loadPendingChanges(storage), [...plan.done, ...landed]))
    await saveEdits(storage, withoutEdits(await loadEdits(storage), [...plan.doneEdits, ...landedEdits]))

    const names = new Map([...plan.hide, ...plan.unhide, ...plan.collections.flatMap((c) => [...c.add, ...c.remove])].map((g) => [g.appId, g.name]))
    const applied = (change: PendingChange): AppliedChange => ({
      appId: change.appId,
      name: names.get(change.appId) ?? `App ${change.appId}`,
      change,
      origin: origins.get(changeKey(change)) ?? { kind: 'you' },
    })
    if (landed.length + failures.length + plan.edits.length > 0) {
      await activity.record({
        kind: 'apply',
        changes: landed.map(applied),
        failed: failures.map((f) => applied(f.change)),
        edits: landedEdits.map(describeEdit),
        failedEdits: editFailures.map(describeEdit),
      })
    }
    return { applied: landed.length + landedEdits.length, failures, editFailures }
  }

  return service
}

export type SteamSyncService = ReturnType<typeof createSteamSyncService>
