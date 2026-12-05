import type { SteamClientState } from '../domain/steam-client.ts'
import type { LibraryService } from '../library/service.ts'
import { NoProfileError } from '../library/service.ts'
import type { KeyValueStorage, SteamClientBridge } from '../ports.ts'
import { changeCount, planSync, verifySync, type SyncFailure, type SyncPlan } from './plan.ts'
import { loadSyncRules, resetSyncRules, saveSyncRules, type SyncRules } from './rules.ts'

export interface SyncPreview {
  readonly plan: SyncPlan
  readonly changes: number
  /** The client state the plan was made from. */
  readonly state: SteamClientState
}

export interface SyncResult {
  readonly applied: number
  /** Changes Steam didn't take, found by reading the state back. */
  readonly failures: readonly SyncFailure[]
}

export interface SteamSyncDeps {
  readonly bridge: SteamClientBridge
  readonly library: Pick<LibraryService, 'getLibrary'>
  /** Where the user's sync rules are kept. */
  readonly storage: KeyValueStorage
}

/** Turns local marks into Steam client changes: preview first, apply only what the user confirmed. */
export function createSteamSyncService({ bridge, library, storage }: SteamSyncDeps) {
  return {
    status: () => bridge.status(),

    getRules: () => loadSyncRules(storage),
    /** Validates and stores the rules; throws InvalidSyncRuleError for unusable input. */
    saveRules: (rules: SyncRules) => saveSyncRules(storage, rules),
    resetRules: () => resetSyncRules(storage),

    async preview(): Promise<SyncPreview> {
      const view = await library.getLibrary()
      if (view === null) throw new NoProfileError()
      const [state, rules] = await Promise.all([bridge.readState(), loadSyncRules(storage)])
      const plan = planSync(view.entries, state, rules)
      return { plan, changes: changeCount(plan), state }
    },

    /** Applies exactly the previewed plan, then reads Steam's state back to check it. */
    async apply(plan: SyncPlan): Promise<SyncResult> {
      const ids = (games: SyncPlan['hide']) => games.map((g) => g.appId)
      if (plan.hide.length > 0) await bridge.setHidden(ids(plan.hide), true)
      if (plan.unhide.length > 0) await bridge.setHidden(ids(plan.unhide), false)
      for (const c of plan.collections) await bridge.addToCollection(c.name, ids(c.add))

      const failures = verifySync(plan, await bridge.readState())
      return { applied: changeCount(plan) - failures.length, failures }
    },
  }
}

export type SteamSyncService = ReturnType<typeof createSteamSyncService>
