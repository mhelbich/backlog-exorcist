import { findWritableCollection, type SteamClientCollection } from '../domain/steam-client.ts'
import type { KeyValueStorage } from '../ports.ts'
import { isRecord, safeJson } from '../util/json.ts'
import { mergeChanges, type PendingChange } from './changes.ts'
import { normalizeCollectionName } from './rules.ts'

/**
 * An edit to a collection itself, queued like the game changes (ADR 0014). Renames and deletes
 * point at Steam's collection ID, since names don't have to be unique; `from` and `name` are the
 * name at the time, for display. Only static user collections can be edited.
 */
export type CollectionEdit =
  | { readonly kind: 'create'; readonly name: string }
  | { readonly kind: 'rename'; readonly id: string; readonly from: string; readonly to: string }
  | { readonly kind: 'delete'; readonly id: string; readonly name: string }

const KEY = 'sync.collection-edits.v1'
/** `uc-` plus visible ASCII without quotes and backslashes: Steam's IDs use letters, digits, `*` and `+`. */
const COLLECTION_ID = /^uc-[\x21\x23-\x5b\x5d-\x7e]{1,60}$/

/** One edit per collection: the last edit to an ID (or the last create of a name) wins. */
export function editKey(edit: CollectionEdit): string {
  return edit.kind === 'create' ? `create:${edit.name}` : `id:${edit.id}`
}

export function sameEdit(a: CollectionEdit, b: CollectionEdit): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

export function mergeEdits(queue: readonly CollectionEdit[], incoming: readonly CollectionEdit[]): CollectionEdit[] {
  const byKey = new Map(queue.map((e) => [editKey(e), e]))
  for (const edit of incoming) {
    byKey.delete(editKey(edit))
    byKey.set(editKey(edit), edit)
  }
  return [...byKey.values()]
}

export function withoutEdits(queue: readonly CollectionEdit[], remove: readonly CollectionEdit[]): CollectionEdit[] {
  return queue.filter((e) => !remove.some((r) => sameEdit(e, r)))
}

function requireName(name: string): string {
  const normalized = normalizeCollectionName(name)
  if (normalized === null) throw new RangeError('A collection needs a name.')
  return normalized
}

/** Checks one edit from the UI or storage; throws for a bad ID or name. */
export function normalizeEdit(edit: CollectionEdit): CollectionEdit {
  if (edit.kind === 'create') return { kind: 'create', name: requireName(edit.name) }
  if (!COLLECTION_ID.test(edit.id)) throw new RangeError(`Not the ID of a user collection: ${edit.id}`)
  if (edit.kind === 'delete') return { kind: 'delete', id: edit.id, name: requireName(edit.name) }
  return { kind: 'rename', id: edit.id, from: requireName(edit.from), to: requireName(edit.to) }
}

/** Lenient: entries that don't parse are dropped, the rest is kept. */
export function parseEdits(raw: unknown): CollectionEdit[] {
  if (!Array.isArray(raw)) return []
  const edits: CollectionEdit[] = []
  for (const item of raw as unknown[]) {
    if (!isRecord(item)) continue
    const str = (key: string) => (typeof item[key] === 'string' ? item[key] : '')
    try {
      if (item['kind'] === 'create') edits.push(normalizeEdit({ kind: 'create', name: str('name') }))
      else if (item['kind'] === 'rename') edits.push(normalizeEdit({ kind: 'rename', id: str('id'), from: str('from'), to: str('to') }))
      else if (item['kind'] === 'delete') edits.push(normalizeEdit({ kind: 'delete', id: str('id'), name: str('name') }))
    } catch {
      // A broken entry is dropped, not the whole queue.
    }
  }
  return mergeEdits([], edits)
}

export async function loadEdits(storage: KeyValueStorage): Promise<CollectionEdit[]> {
  const raw = await storage.get(KEY)
  return raw === null ? [] : parseEdits(safeJson(raw))
}

export async function saveEdits(storage: KeyValueStorage, edits: readonly CollectionEdit[]): Promise<void> {
  if (edits.length === 0) await storage.delete(KEY)
  else await storage.set(KEY, JSON.stringify(edits))
}

/**
 * Game changes follow the collection edits: changes for a renamed collection move to its new
 * name, changes for a deleted one are dropped.
 */
export function retargetChanges(changes: readonly PendingChange[], edits: readonly CollectionEdit[]): PendingChange[] {
  let out = [...changes]
  for (const edit of edits) {
    if (edit.kind === 'rename') {
      out = out.map((c) => (c.kind === 'collection' && c.collection === edit.from ? { ...c, collection: edit.to } : c))
    } else if (edit.kind === 'delete') {
      out = out.filter((c) => c.kind !== 'collection' || c.collection !== edit.name)
    }
  }
  return mergeChanges([], out)
}

export interface PendingQueue {
  readonly changes: readonly PendingChange[]
  readonly edits: readonly CollectionEdit[]
}

/**
 * Adds one edit to the queue and moves the game changes along. A second rename of the same
 * collection keeps Steam's name as `from`; renaming it back to that name drops the rename.
 * Deleting drops the game changes for the collection under its current and its queued name.
 */
export function queueEdit(queue: PendingQueue, incoming: CollectionEdit): { changes: PendingChange[]; edits: CollectionEdit[] } {
  const edit = normalizeEdit(incoming)
  const previous = edit.kind === 'create' ? undefined : queue.edits.find((e) => e.kind !== 'create' && e.id === edit.id)
  const queuedName = previous?.kind === 'rename' ? previous.to : null
  let changes = [...queue.changes]
  let edits = [...queue.edits]

  if (edit.kind === 'rename') {
    const steamName = previous?.kind === 'rename' ? previous.from : edit.from
    changes = retargetChanges(changes, [{ ...edit, from: queuedName ?? edit.from }])
    edits = edits.filter((e) => e !== previous)
    if (edit.to !== steamName) edits = mergeEdits(edits, [{ ...edit, from: steamName }])
  } else if (edit.kind === 'delete') {
    const steamName = previous?.kind === 'rename' ? previous.from : edit.name
    changes = retargetChanges(changes, [{ ...edit, name: queuedName ?? edit.name }])
    edits = mergeEdits(edits, [{ ...edit, name: steamName }])
  } else {
    edits = mergeEdits(edits, [edit])
  }
  return { changes, edits }
}

/** Takes edits out of the queue; game changes that followed a discarded rename move back. */
export function discardEdits(queue: PendingQueue, discarded: readonly CollectionEdit[]): { changes: PendingChange[]; edits: CollectionEdit[] } {
  const reverse = discarded.flatMap((e): CollectionEdit[] => (e.kind === 'rename' ? [{ ...e, from: e.to, to: e.from }] : []))
  return { changes: retargetChanges(queue.changes, reverse), edits: withoutEdits(queue.edits, discarded) }
}

/**
 * The collection names as the queue will leave them: renamed ones under their new name, deleted
 * ones gone, created ones added. Used to offer collections in menus.
 */
export function queuedCollectionNames(collections: readonly { id: string; name: string }[], edits: readonly CollectionEdit[]): string[] {
  const names = new Map(collections.map((c) => [c.id, c.name]))
  const extra: string[] = []
  for (const edit of edits) {
    if (edit.kind === 'rename') names.set(edit.id, edit.to)
    else if (edit.kind === 'delete') names.delete(edit.id)
    else extra.push(edit.name)
  }
  return [...new Set([...names.values(), ...extra])]
}

type Verdict = 'done' | 'todo' | { readonly skip: string }

/** Where a queued collection edit stands against this client state. */
export function judgeEdit(edit: CollectionEdit, collections: readonly SteamClientCollection[]): Verdict {
  if (edit.kind === 'create') {
    if (findWritableCollection(collections, edit.name)) return 'done'
    if (collections.some((c) => c.name === edit.name)) return { skip: `"${edit.name}" is taken by a dynamic or system collection.` }
    return 'todo'
  }
  const current = collections.find((c) => c.id === edit.id)
  if (!current) return edit.kind === 'delete' ? 'done' : { skip: `"${edit.from}" no longer exists in Steam.` }
  if (current.dynamic || !current.editable) return { skip: `"${current.name}" is a dynamic collection, so the app leaves it alone.` }
  if (edit.kind === 'rename') return current.name === edit.to ? 'done' : 'todo'
  return 'todo'
}

const NEW_ID = 'uc-(new)'

/** The collections as they'd be after these edits: what game changes are judged against. */
export function editedCollections(collections: readonly SteamClientCollection[], edits: readonly CollectionEdit[]): SteamClientCollection[] {
  let out = [...collections]
  for (const edit of edits) {
    if (edit.kind === 'create') {
      if (!findWritableCollection(out, edit.name)) out.push({ id: NEW_ID, name: edit.name, dynamic: false, editable: true, appIds: [] })
    } else if (edit.kind === 'rename') {
      out = out.map((c) => (c.id === edit.id ? { ...c, name: edit.to } : c))
    } else {
      out = out.filter((c) => c.id !== edit.id)
    }
  }
  return out
}

/** The ID of an existing collection; null for one that only exists once the edits are applied. */
export function realCollectionId(collection: SteamClientCollection | undefined): string | null {
  return collection && collection.id !== NEW_ID ? collection.id : null
}

/** "create "Coop"", "rename "A" to "B"", "delete "A"", for messages. */
export function describeEdit(edit: CollectionEdit): string {
  if (edit.kind === 'create') return `create "${edit.name}"`
  if (edit.kind === 'rename') return `rename "${edit.from}" to "${edit.to}"`
  return `delete "${edit.name}"`
}
