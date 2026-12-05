import { MARKS } from '../domain/mark.ts'
import { findWritableCollection, type SteamClientState } from '../domain/steam-client.ts'
import type { LibraryEntry } from '../library/service.ts'
import { DEFAULT_SYNC_RULES, type SyncRules } from './rules.ts'

export interface SyncGame {
  readonly appId: number
  readonly name: string
}

export interface CollectionChange {
  readonly name: string
  /** null: the collection doesn't exist yet and will be created. */
  readonly existingId: string | null
  readonly add: readonly SyncGame[]
}

export interface SyncPlan {
  readonly hide: readonly SyncGame[]
  readonly unhide: readonly SyncGame[]
  /** Only collections that get at least one game. */
  readonly collections: readonly CollectionChange[]
  /** Changes the plan skips, as sentences for the user. */
  readonly skipped: readonly string[]
}

/**
 * What has to change in Steam so that it matches the marks under these rules. Additive only:
 * it never removes a game from a collection and never touches unmarked games.
 */
export function planSync(
  entries: readonly LibraryEntry[],
  state: Pick<SteamClientState, 'hidden' | 'collections'>,
  rules: SyncRules = DEFAULT_SYNC_RULES,
): SyncPlan {
  const hidden = new Set(state.hidden)
  const hide: SyncGame[] = []
  const unhide: SyncGame[] = []
  /** Collection name → games to put there, in mark order. Several marks can share a collection. */
  const wanted = new Map<string, LibraryEntry[]>()

  for (const mark of MARKS) {
    const rule = rules[mark]
    const marked = entries.filter((e) => e.mark === mark)
    if (rule.visibility === 'hide') hide.push(...marked.filter((e) => !hidden.has(e.game.appId)).map(game))
    if (rule.visibility === 'unhide') unhide.push(...marked.filter((e) => hidden.has(e.game.appId)).map(game))
    if (rule.collection !== null && marked.length > 0) {
      wanted.set(rule.collection, [...(wanted.get(rule.collection) ?? []), ...marked])
    }
  }

  const collections: CollectionChange[] = []
  const skipped: string[] = []
  for (const [name, marked] of wanted) {
    const target = findWritableCollection(state.collections, name)
    if (target === undefined && state.collections.some((c) => c.name === name)) {
      skipped.push(`"${name}" exists in Steam but is a dynamic or system collection, so games can't be added to it.`)
      continue
    }
    const present = new Set(target?.appIds)
    const add = marked.filter((e) => !present.has(e.game.appId)).map(game)
    if (add.length > 0) collections.push({ name, existingId: target?.id ?? null, add })
  }

  return { hide, unhide, collections, skipped }
}

function game(e: LibraryEntry): SyncGame {
  return { appId: e.game.appId, name: e.game.name }
}

export function changeCount(plan: SyncPlan): number {
  return plan.hide.length + plan.unhide.length + plan.collections.reduce((n, c) => n + c.add.length, 0)
}

export interface SyncFailure {
  readonly game: SyncGame
  readonly change: 'hide' | 'unhide' | `add to "${string}"`
}

/** Compares the plan with the state read back after applying it. */
export function verifySync(plan: SyncPlan, after: Pick<SteamClientState, 'hidden' | 'collections'>): SyncFailure[] {
  const hidden = new Set(after.hidden)
  const failures: SyncFailure[] = [
    ...plan.hide.filter((g) => !hidden.has(g.appId)).map((game) => ({ game, change: 'hide' as const })),
    ...plan.unhide.filter((g) => hidden.has(g.appId)).map((game) => ({ game, change: 'unhide' as const })),
  ]
  for (const c of plan.collections) {
    const present = new Set(findWritableCollection(after.collections, c.name)?.appIds)
    for (const game of c.add) {
      if (!present.has(game.appId)) failures.push({ game, change: `add to "${c.name}"` })
    }
  }
  return failures
}
