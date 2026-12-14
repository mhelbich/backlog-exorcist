import type { Mark } from '../domain/mark.ts'
import { LibraryRepository } from '../library/repository.ts'
import type { KeyValueStorage } from '../ports.ts'
import { loadAutomations } from '../sync/automations.ts'
import { loadPendingChanges } from '../sync/changes.ts'
import { loadEdits } from '../sync/edits.ts'
import { loadRuleExceptions } from '../sync/pending.ts'
import { loadStatusGroup } from '../sync/status.ts'
import { isRecord } from '../util/json.ts'

/**
 * Backups of the user's decisions (ADR 0027): what Steam doesn't know and nothing can fetch again.
 * Marks, the status group, rules and their exceptions, pending changes and collection edits, the
 * profile, and the theme the interface passes in. Library, store data and achievements are left
 * out: a sync fetches them again. The stored values are copied as they are; their keys carry a
 * version, so the app's own readers handle old backups.
 */

export const BACKUP_FORMAT = 'backlog-exorcist-backup'
export const BACKUP_VERSION = 1

/** The storage keys a backup holds. Replacing means: every key here takes the backup's value, or goes. */
export const BACKUP_KEYS = [
  'library.marks.v1',
  'profile.v1',
  'status.group.v1',
  'sync.automations.v1',
  'sync.rules.v1',
  'sync.rule-exceptions.v1',
  'sync.pending.v1',
  'sync.collection-edits.v1',
] as const

/** Backups beyond this size aren't backups of this app. */
export const BACKUP_MAX_BYTES = 10 * 1024 * 1024

export interface Backup {
  readonly createdAt: Date
  /** The app version that wrote it. */
  readonly appVersion: string
  /** Stored values by key, as strings (what KeyValueStorage holds). */
  readonly data: Readonly<Partial<Record<(typeof BACKUP_KEYS)[number], string>>>
  /** The interface's theme settings, opaque to core; null when there were none. */
  readonly theme: unknown
}

export class BackupError extends Error {
  override readonly name = 'BackupError'
}

export async function createBackup(storage: KeyValueStorage, { appVersion, theme, now = new Date() }: { appVersion: string; theme: unknown; now?: Date }): Promise<string> {
  const data: Record<string, string> = {}
  for (const key of BACKUP_KEYS) {
    const value = await storage.get(key)
    if (value !== null) data[key] = value
  }
  return `${JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION, createdAt: now.toISOString(), appVersion, data, theme: theme ?? null }, null, 2)}\n`
}

/** Checks a file's text; throws BackupError with a readable reason when it isn't a usable backup. */
export function readBackup(text: string): Backup {
  if (text.length > BACKUP_MAX_BYTES) throw new BackupError('The file is too large to be a backup of this app.')
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new BackupError('The file isn\'t a backup: it\'s not valid JSON.')
  }
  if (!isRecord(raw) || raw['format'] !== BACKUP_FORMAT) throw new BackupError('The file isn\'t a Backlog Exorcist backup.')
  const version = raw['version']
  if (typeof version !== 'number' || version > BACKUP_VERSION) throw new BackupError('The backup was made by a newer version of the app. Update the app first.')
  const createdAt = new Date(typeof raw['createdAt'] === 'string' ? raw['createdAt'] : Number.NaN)
  if (Number.isNaN(createdAt.getTime())) throw new BackupError('The backup has no valid date.')
  const rawData = raw['data']
  if (!isRecord(rawData)) throw new BackupError('The backup holds no data.')
  const data: Partial<Record<(typeof BACKUP_KEYS)[number], string>> = {}
  for (const key of BACKUP_KEYS) {
    const value = rawData[key]
    if (typeof value === 'string') data[key] = value
  }
  return { createdAt, appVersion: typeof raw['appVersion'] === 'string' ? raw['appVersion'] : 'unknown', data, theme: raw['theme'] ?? null }
}

/** A storage that holds only the backup, read with the app's own readers. */
class BackupStorage implements KeyValueStorage {
  readonly #data: ReadonlyMap<string, string>
  constructor(backup: Backup) {
    this.#data = new Map(Object.entries(backup.data))
  }
  get(key: string): Promise<string | null> {
    return Promise.resolve(this.#data.get(key) ?? null)
  }
  set(): Promise<void> {
    return Promise.reject(new Error('A backup is read only.'))
  }
  delete(): Promise<void> {
    return Promise.reject(new Error('A backup is read only.'))
  }
}

export interface BackupContents {
  readonly marks: ReadonlyMap<number, Mark>
  readonly profile: string | null
  readonly statuses: readonly string[] | null
  readonly rules: number
  readonly exceptions: number
  readonly pending: number
  readonly edits: number
}

async function contentsOf(storage: KeyValueStorage): Promise<BackupContents> {
  const repo = new LibraryRepository(storage)
  const [marks, profile, group, rules, exceptions, pending, edits] = await Promise.all([
    repo.getMarks(),
    repo.getSteamId(),
    loadStatusGroup(storage),
    loadAutomations(storage),
    loadRuleExceptions(storage),
    loadPendingChanges(storage),
    loadEdits(storage),
  ])
  return {
    marks,
    profile,
    statuses: group === null ? null : group.statuses.map((s) => s.name),
    rules: rules.length,
    exceptions: exceptions.length,
    pending: pending.length,
    edits: edits.length,
  }
}

/** What importing would change, for the preview. */
export interface ImportPreview {
  readonly backup: BackupContents
  readonly current: BackupContents
  readonly marks: { readonly added: number; readonly changed: number; readonly removed: number }
  readonly profileChanges: boolean
}

export async function previewImport(storage: KeyValueStorage, backup: Backup): Promise<ImportPreview> {
  const [next, current] = await Promise.all([contentsOf(new BackupStorage(backup)), contentsOf(storage)])
  let added = 0
  let changed = 0
  for (const [appId, mark] of next.marks) {
    const now = current.marks.get(appId)
    if (now === undefined) added += 1
    else if (now !== mark) changed += 1
  }
  const removed = [...current.marks.keys()].filter((appId) => !next.marks.has(appId)).length
  return { backup: next, current, marks: { added, changed, removed }, profileChanges: next.profile !== current.profile }
}

/** Replaces the user's decisions with the backup's: every backup key takes its value, or is removed. */
export async function applyBackup(storage: KeyValueStorage, backup: Backup): Promise<void> {
  for (const key of BACKUP_KEYS) {
    const value = backup.data[key]
    if (value === undefined) await storage.delete(key)
    else await storage.set(key, value)
  }
}
