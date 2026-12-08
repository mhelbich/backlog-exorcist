import type { KeyValueStorage } from '../ports.ts'
import { isRecord, safeJson } from '../util/json.ts'
import type { PendingChange } from './changes.ts'
import type { CollectionEdit } from './edits.ts'
import { InvalidSyncRuleError, normalizeCollectionName } from './rules.ts'

/**
 * The status group (ADR 0017): an ordered list of play statuses, each backed by a static Steam
 * user collection, and exclusive: setting one takes the game out of the others. Opt-in.
 */

export interface StatusDef {
  /** Stable local key; the name and the collection can change. */
  readonly key: string
  /** The collection's name when the group was set up; used until the collection's ID is known. */
  readonly name: string
  /** Steam's collection ID (`uc-...`) once the collection exists, so renames in Steam don't break it. */
  readonly collectionId: string | null
}

export interface StatusGroup {
  readonly statuses: readonly StatusDef[]
}

/** The recommended setup, offered with an explanation; names can be changed before it's created. */
export const RECOMMENDED_STATUSES = ['Playing', 'Play next', 'On hold', 'Completed', 'Dropped'] as const
export const MAX_STATUSES = 10

/**
 * - linked: the collection exists (or exists after queued edits)
 * - queued: its creation is queued and happens on apply
 * - missing: neither; deleted in Steam, or its creation was discarded
 */
export type StatusState = 'linked' | 'queued' | 'missing'

export interface ResolvedStatus {
  readonly key: string
  /** The collection's current name, following renames in Steam and queued ones. */
  readonly name: string
  readonly collectionId: string | null
  readonly state: StatusState
}

/** A collection as the library knows it from the last Steam read. */
export interface CollectionRef {
  readonly id: string
  readonly name: string
  readonly writable: boolean
}

/**
 * Current names and states. A status without an ID links to a writable collection with its name;
 * the caller stores newly found IDs (`linkedGroup`).
 */
export function resolveStatuses(group: StatusGroup, collections: readonly CollectionRef[], edits: readonly CollectionEdit[]): ResolvedStatus[] {
  return group.statuses.map((s): ResolvedStatus => {
    if (s.collectionId !== null) {
      const id = s.collectionId
      const collection = collections.find((c) => c.id === id)
      const deleted = edits.some((e) => e.kind === 'delete' && e.id === id)
      if (collection === undefined || deleted) return { key: s.key, name: s.name, collectionId: id, state: 'missing' }
      const renamed = edits.findLast((e) => e.kind === 'rename' && e.id === id)
      return { key: s.key, name: renamed?.kind === 'rename' ? renamed.to : collection.name, collectionId: id, state: 'linked' }
    }
    const existing = collections.find((c) => c.writable && c.name === s.name)
    if (existing) return { key: s.key, name: existing.name, collectionId: existing.id, state: 'linked' }
    const queued = edits.some((e) => e.kind === 'create' && e.name === s.name)
    return { key: s.key, name: s.name, collectionId: null, state: queued ? 'queued' : 'missing' }
  })
}

/** The group with IDs that resolving found; null when nothing new was linked. */
export function linkedGroup(group: StatusGroup, resolved: readonly ResolvedStatus[]): StatusGroup | null {
  const found = (s: StatusDef) => (s.collectionId === null ? (resolved.find((x) => x.key === s.key)?.collectionId ?? null) : null)
  if (!group.statuses.some((s) => found(s) !== null)) return null
  return { statuses: group.statuses.map((s) => ({ ...s, collectionId: s.collectionId ?? found(s) })) }
}

/** A game's collections, with its queued additions and removals. */
export interface Membership {
  readonly collections: readonly string[]
  readonly pendingAdd: readonly string[]
  readonly pendingRemove: readonly string[]
}

/** In the collection, or will be once the queue is applied. */
export function isIn(m: Membership, name: string): boolean {
  return !m.pendingRemove.includes(name) && (m.collections.includes(name) || m.pendingAdd.includes(name))
}

/** The game's statuses (keys), in group order: none, one, or several when Steam has it in more than one. */
export function statusesOf(m: Membership, statuses: readonly ResolvedStatus[]): string[] {
  return statuses.filter((s) => s.state !== 'missing' && isIn(m, s.name)).map((s) => s.key)
}

/**
 * Changes that give the game exactly this status (or none for null): into its collection, out of
 * the group's others it's in. Missing statuses are left alone.
 */
export function statusChanges(appId: number, m: Membership, statuses: readonly ResolvedStatus[], target: string | null): PendingChange[] {
  return statuses
    .filter((s) => s.state !== 'missing')
    .flatMap((s): PendingChange[] => {
      const inIt = isIn(m, s.name)
      if (s.key === target && !inIt) return [{ kind: 'collection', appId, collection: s.name, member: true }]
      if (s.key !== target && inIt) return [{ kind: 'collection', appId, collection: s.name, member: false }]
      return []
    })
}

/** Trimmed, valid collection names, no duplicates (ignoring case), 1 to MAX_STATUSES. */
export function normalizeStatusNames(names: readonly string[]): string[] {
  const out: string[] = []
  for (const raw of names) {
    const name = normalizeCollectionName(raw.trim() === '' ? null : raw)
    if (name === null) continue
    if (out.some((n) => n.toLowerCase() === name.toLowerCase())) throw new InvalidSyncRuleError(`"${name}" is in the list twice.`)
    out.push(name)
  }
  if (out.length === 0) throw new InvalidSyncRuleError('A status group needs at least one status.')
  if (out.length > MAX_STATUSES) throw new InvalidSyncRuleError(`At most ${MAX_STATUSES} statuses.`)
  return out
}

/**
 * A new group for these names: existing writable collections with the same name are used, the
 * others need a queued "create". Returns the group and the edits to queue.
 */
export function newStatusGroup(names: readonly string[], collections: readonly CollectionRef[]): { group: StatusGroup; creates: CollectionEdit[] } {
  const creates: CollectionEdit[] = []
  const statuses = normalizeStatusNames(names).map((name, i): StatusDef => {
    const existing = collections.find((c) => c.writable && c.name === name)
    if (!existing) creates.push({ kind: 'create', name })
    return { key: `s${i + 1}-${Math.random().toString(36).slice(2, 8)}`, name, collectionId: existing?.id ?? null }
  })
  return { group: { statuses }, creates }
}

// ---- storage -----------------------------------------------------------------

const KEY = 'status.group.v1'
const STATUS_KEY = /^[a-z0-9-]{1,40}$/
const COLLECTION_ID = /^uc-[\x21\x23-\x5b\x5d-\x7e]{1,60}$/

/** Lenient: broken entries are dropped; no usable status means no group. */
export function parseStatusGroup(raw: unknown): StatusGroup | null {
  if (!isRecord(raw) || !Array.isArray(raw['statuses'])) return null
  const statuses: StatusDef[] = []
  for (const item of raw['statuses'].slice(0, MAX_STATUSES)) {
    if (!isRecord(item)) continue
    const { key, name, collectionId } = item
    if (typeof key !== 'string' || !STATUS_KEY.test(key) || statuses.some((s) => s.key === key)) continue
    if (typeof name !== 'string') continue
    try {
      const valid = normalizeCollectionName(name)
      if (valid === null) continue
      statuses.push({ key, name: valid, collectionId: typeof collectionId === 'string' && COLLECTION_ID.test(collectionId) ? collectionId : null })
    } catch {
      // A broken entry is dropped.
    }
  }
  return statuses.length > 0 ? { statuses } : null
}

export async function loadStatusGroup(storage: KeyValueStorage): Promise<StatusGroup | null> {
  return parseStatusGroup(safeJson(await storage.get(KEY)))
}

export async function saveStatusGroup(storage: KeyValueStorage, group: StatusGroup): Promise<void> {
  await storage.set(KEY, JSON.stringify(group))
}

export async function deleteStatusGroup(storage: KeyValueStorage): Promise<void> {
  await storage.delete(KEY)
}
