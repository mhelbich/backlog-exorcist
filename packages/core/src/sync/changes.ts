import { MARKS } from '../domain/mark.ts'
import type { LibraryEntry } from '../library/service.ts'
import type { KeyValueStorage } from '../ports.ts'
import { isRecord, safeJson } from '../util/json.ts'
import { DEFAULT_SYNC_RULES, normalizeCollectionName, type SyncRules } from './rules.ts'

/**
 * An edit to Steam's organization that the user queued in the app (ADR 0012). Nothing is written
 * until the queue is reviewed against fresh client state and applied.
 */
export type PendingChange =
  | { readonly kind: 'hidden'; readonly appId: number; readonly hidden: boolean }
  | { readonly kind: 'collection'; readonly appId: number; readonly collection: string; readonly member: boolean }

const KEY = 'sync.pending.v1'

/** Changes with the same key replace each other: the last edit to an app's visibility or membership wins. */
export function changeKey(change: PendingChange): string {
  return change.kind === 'hidden' ? `hidden:${change.appId}` : `collection:${change.appId}:${change.collection}`
}

export function sameChange(a: PendingChange, b: PendingChange): boolean {
  if (changeKey(a) !== changeKey(b)) return false
  return a.kind === 'hidden' ? b.kind === 'hidden' && a.hidden === b.hidden : b.kind === 'collection' && a.member === b.member
}

/** Adds `incoming` to the queue; a later edit replaces an earlier one with the same key and moves to the end. */
export function mergeChanges(queue: readonly PendingChange[], incoming: readonly PendingChange[]): PendingChange[] {
  const byKey = new Map(queue.map((c) => [changeKey(c), c]))
  for (const change of incoming) {
    const key = changeKey(change)
    byKey.delete(key)
    byKey.set(key, change)
  }
  return [...byKey.values()]
}

/** Removes exactly these changes. A queued change that was edited in the meantime stays. */
export function withoutChanges(queue: readonly PendingChange[], remove: readonly PendingChange[]): PendingChange[] {
  return queue.filter((c) => !remove.some((r) => sameChange(c, r)))
}

/** Whether the stored client snapshot (as joined into the library) already shows this change. */
export function shownInSnapshot(change: PendingChange, entry: LibraryEntry | undefined): boolean {
  const steam = entry?.steam
  if (!steam) return false
  return change.kind === 'hidden' ? steam.hidden === change.hidden : steam.collections.includes(change.collection) === change.member
}

/**
 * The changes the mark rules ask for: one per marked game and rule part. Not diffed against Steam;
 * the queue and the apply plan drop what Steam already has. Only adds to collections, never removes.
 */
export function changesFromMarks(entries: readonly LibraryEntry[], rules: SyncRules = DEFAULT_SYNC_RULES): PendingChange[] {
  const changes: PendingChange[] = []
  for (const mark of MARKS) {
    const rule = rules[mark]
    for (const { game } of entries.filter((e) => e.mark === mark)) {
      if (rule.visibility !== 'unchanged') changes.push({ kind: 'hidden', appId: game.appId, hidden: rule.visibility === 'hide' })
      if (rule.collection !== null) changes.push({ kind: 'collection', appId: game.appId, collection: rule.collection, member: true })
    }
  }
  return changes
}

/** Checks one change from the UI or storage; throws InvalidSyncRuleError for a bad collection name. */
export function normalizeChange(change: PendingChange): PendingChange {
  if (!Number.isInteger(change.appId) || change.appId <= 0) throw new RangeError(`Not a Steam app ID: ${String(change.appId)}`)
  if (change.kind === 'hidden') return { kind: 'hidden', appId: change.appId, hidden: change.hidden }
  const collection = normalizeCollectionName(change.collection)
  if (collection === null) throw new RangeError('A collection change needs a collection name.')
  return { kind: 'collection', appId: change.appId, collection, member: change.member }
}

/** Lenient: entries that don't parse are dropped, the rest is kept. */
export function parsePendingChanges(raw: unknown): PendingChange[] {
  if (!Array.isArray(raw)) return []
  const changes: PendingChange[] = []
  for (const item of raw as unknown[]) {
    if (!isRecord(item) || typeof item['appId'] !== 'number') continue
    try {
      if (item['kind'] === 'hidden' && typeof item['hidden'] === 'boolean') {
        changes.push(normalizeChange({ kind: 'hidden', appId: item['appId'], hidden: item['hidden'] }))
      } else if (item['kind'] === 'collection' && typeof item['collection'] === 'string' && typeof item['member'] === 'boolean') {
        changes.push(normalizeChange({ kind: 'collection', appId: item['appId'], collection: item['collection'], member: item['member'] }))
      }
    } catch {
      // A broken entry is dropped, not the whole queue.
    }
  }
  return mergeChanges([], changes)
}

export async function loadPendingChanges(storage: KeyValueStorage): Promise<PendingChange[]> {
  const raw = await storage.get(KEY)
  return raw === null ? [] : parsePendingChanges(safeJson(raw))
}

export async function savePendingChanges(storage: KeyValueStorage, changes: readonly PendingChange[]): Promise<void> {
  if (changes.length === 0) await storage.delete(KEY)
  else await storage.set(KEY, JSON.stringify(changes))
}
