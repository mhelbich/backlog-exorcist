import { findWritableCollection, type SteamClientState } from '../domain/steam-client.ts'
import type { PendingChange } from './changes.ts'
import { editedCollections, judgeEdit, realCollectionId, type CollectionEdit } from './edits.ts'

export interface SyncGame {
  readonly appId: number
  readonly name: string
}

export interface CollectionChange {
  readonly name: string
  /** null: the collection doesn't exist yet and will be created. */
  readonly existingId: string | null
  readonly add: readonly SyncGame[]
  readonly remove: readonly SyncGame[]
}

export interface SkippedChange {
  readonly change: PendingChange
  readonly game: SyncGame
  readonly reason: string
}

export interface SkippedEdit {
  readonly edit: CollectionEdit
  readonly reason: string
}

/** The queued changes, diffed against fresh client state. */
export interface SyncPlan {
  /** Collection edits to write: creates and renames before the game changes, deletes after them. */
  readonly edits: readonly CollectionEdit[]
  /** Queued edits Steam already has. */
  readonly doneEdits: readonly CollectionEdit[]
  readonly skippedEdits: readonly SkippedEdit[]
  readonly hide: readonly SyncGame[]
  readonly unhide: readonly SyncGame[]
  /** Only collections with at least one game to add or remove. */
  readonly collections: readonly CollectionChange[]
  /** Queued changes Steam already has. They leave the queue when the plan is applied. */
  readonly done: readonly PendingChange[]
  /** Queued changes that can't be applied. They stay queued until the user discards them. */
  readonly skipped: readonly SkippedChange[]
}

type ClientOrganization = Pick<SteamClientState, 'hidden' | 'collections'>
type Verdict = 'done' | 'todo' | { readonly skip: string }

/** Where a queued change stands against this client state. */
export function judgeChange(change: PendingChange, state: ClientOrganization): Verdict {
  if (change.kind === 'hidden') return state.hidden.includes(change.appId) === change.hidden ? 'done' : 'todo'

  const target = findWritableCollection(state.collections, change.collection)
  if (target) return target.appIds.includes(change.appId) === change.member ? 'done' : 'todo'

  const others = state.collections.filter((c) => c.name === change.collection)
  if (others.length === 0) return change.member ? 'todo' : 'done'
  if (!change.member && !others.some((c) => c.appIds.includes(change.appId))) return 'done'
  return { skip: `"${change.collection}" is a dynamic or system collection, so the app can't change it.` }
}

/**
 * What has to happen in Steam for the queue to be true. Changes Steam already has are listed as
 * done, changes it can't take as skipped; nothing outside the queue is touched.
 */
export function planChanges(
  queue: readonly PendingChange[],
  state: ClientOrganization,
  nameOf: (appId: number) => string = (appId) => `App ${appId}`,
  queuedEdits: readonly CollectionEdit[] = [],
): SyncPlan {
  const edits: CollectionEdit[] = []
  const doneEdits: CollectionEdit[] = []
  const skippedEdits: SkippedEdit[] = []
  for (const edit of queuedEdits) {
    const verdict = judgeEdit(edit, state.collections)
    if (verdict === 'done') doneEdits.push(edit)
    else if (verdict === 'todo') edits.push(edit)
    else skippedEdits.push({ edit, reason: verdict.skip })
  }
  // Game changes are judged against the collections as the edits will leave them.
  const after: ClientOrganization = { hidden: state.hidden, collections: editedCollections(state.collections, edits) }

  const game = (appId: number): SyncGame => ({ appId, name: nameOf(appId) })
  const hide: SyncGame[] = []
  const unhide: SyncGame[] = []
  const collections = new Map<string, { add: SyncGame[]; remove: SyncGame[] }>()
  const done: PendingChange[] = []
  const skipped: SkippedChange[] = []

  for (const change of queue) {
    const verdict = judgeChange(change, after)
    if (verdict === 'done') {
      done.push(change)
    } else if (verdict !== 'todo') {
      skipped.push({ change, game: game(change.appId), reason: verdict.skip })
    } else if (change.kind === 'hidden') {
      const list = change.hidden ? hide : unhide
      list.push(game(change.appId))
    } else {
      const entry = collections.get(change.collection) ?? { add: [], remove: [] }
      const list = change.member ? entry.add : entry.remove
      list.push(game(change.appId))
      collections.set(change.collection, entry)
    }
  }

  return {
    edits,
    doneEdits,
    skippedEdits,
    hide,
    unhide,
    collections: [...collections].map(([name, c]) => ({
      name,
      existingId: realCollectionId(findWritableCollection(after.collections, name)),
      add: c.add,
      remove: c.remove,
    })),
    done,
    skipped,
  }
}

/** The changes this plan writes, as queue entries. */
export function plannedChanges(plan: SyncPlan): PendingChange[] {
  return [
    ...plan.hide.map((g): PendingChange => ({ kind: 'hidden', appId: g.appId, hidden: true })),
    ...plan.unhide.map((g): PendingChange => ({ kind: 'hidden', appId: g.appId, hidden: false })),
    ...plan.collections.flatMap((c) => [
      ...c.add.map((g): PendingChange => ({ kind: 'collection', appId: g.appId, collection: c.name, member: true })),
      ...c.remove.map((g): PendingChange => ({ kind: 'collection', appId: g.appId, collection: c.name, member: false })),
    ]),
  ]
}

export function changeCount(plan: SyncPlan): number {
  return plan.edits.length + plan.hide.length + plan.unhide.length + plan.collections.reduce((n, c) => n + c.add.length + c.remove.length, 0)
}

export interface SyncFailure {
  readonly game: SyncGame
  readonly change: PendingChange
}

/** The planned collection edits Steam doesn't show after applying. */
export function verifyEdits(plan: SyncPlan, after: ClientOrganization): CollectionEdit[] {
  return plan.edits.filter((edit) => judgeEdit(edit, after.collections) !== 'done')
}

/** The planned changes Steam doesn't show after applying, found by reading its state back. */
export function verifySync(plan: SyncPlan, after: ClientOrganization): SyncFailure[] {
  const names = new Map(
    [...plan.hide, ...plan.unhide, ...plan.collections.flatMap((c) => [...c.add, ...c.remove])].map((g) => [g.appId, g.name]),
  )
  return plannedChanges(plan)
    .filter((change) => judgeChange(change, after) !== 'done')
    .map((change) => ({ game: { appId: change.appId, name: names.get(change.appId) ?? `App ${change.appId}` }, change }))
}

/** "hide", "add to "Coop"" and so on, for messages. */
export function describeChange(change: PendingChange): string {
  if (change.kind === 'hidden') return change.hidden ? 'hide' : 'unhide'
  return change.member ? `add to "${change.collection}"` : `remove from "${change.collection}"`
}
