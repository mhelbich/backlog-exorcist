import { describe, expect, it } from 'vitest'
import {
  applyBackup,
  BACKUP_KEYS,
  BackupError,
  createBackup,
  LibraryRepository,
  loadPendingChanges,
  previewImport,
  readBackup,
} from '../src/index.ts'
import { MemoryStorage } from '../src/testing/fakes.ts'
import { TEST_STEAM_ID } from './fixtures/steam.ts'

async function decided(): Promise<MemoryStorage> {
  const storage = new MemoryStorage()
  const repo = new LibraryRepository(storage)
  await repo.saveMarks(new Map([[1, 'junk'], [2, 'keep'], [3, 'keep']]))
  await repo.setSteamId(TEST_STEAM_ID as never)
  await storage.set('sync.pending.v1', JSON.stringify([{ kind: 'hidden', appId: 1, hidden: true }]))
  // Re-fetchable data stays out of backups.
  await storage.set('store.details.v1', '{"lots":"of data"}')
  return storage
}

describe('backups', () => {
  it('hold the decisions, not what a sync fetches again, and read back', async () => {
    const text = await createBackup(await decided(), { appVersion: '0.2.0', theme: { primary: 'violet' }, now: new Date('2026-12-14T12:00:00Z') })
    expect(text).not.toContain('store.details')
    const backup = readBackup(text)
    expect(backup).toMatchObject({ appVersion: '0.2.0', theme: { primary: 'violet' }, createdAt: new Date('2026-12-14T12:00:00Z') })
    expect(Object.keys(backup.data).sort()).toEqual(['library.marks.v1', 'profile.v1', 'sync.pending.v1'])
    expect(BACKUP_KEYS).toContain('sync.automations.v1')
  })

  it('preview what an import changes, then replace', async () => {
    const backup = readBackup(await createBackup(await decided(), { appVersion: '0.2.0', theme: null }))
    const target = new MemoryStorage()
    const repo = new LibraryRepository(target)
    await repo.saveMarks(new Map([[2, 'junk'], [9, 'keep']]))
    await target.set('sync.collection-edits.v1', JSON.stringify([{ kind: 'create', name: 'Gone after import' }]))

    const preview = await previewImport(target, backup)
    expect(preview.marks).toEqual({ added: 2, changed: 1, removed: 1 })
    expect(preview.profileChanges).toBe(true)
    expect(preview.backup.pending).toBe(1)

    await applyBackup(target, backup)
    expect([...(await repo.getMarks())]).toEqual([[1, 'junk'], [2, 'keep'], [3, 'keep']])
    await expect(loadPendingChanges(target)).resolves.toHaveLength(1)
    // Replace: what the backup doesn't hold is gone.
    await expect(target.get('sync.collection-edits.v1')).resolves.toBeNull()
  })

  it('refuse files that aren\'t backups of this app, or are from a newer version', () => {
    expect(() => readBackup('not json')).toThrow(BackupError)
    expect(() => readBackup('{"format":"something else"}')).toThrow('isn\'t a Backlog Exorcist backup')
    expect(() => readBackup('{"format":"backlog-exorcist-backup","version":99,"createdAt":"2026-12-14T00:00:00Z","data":{}}')).toThrow('newer version')
    expect(() => readBackup('{"format":"backlog-exorcist-backup","version":1,"createdAt":"2026-12-14T00:00:00Z","data":{"unknown.v1":"x","library.marks.v1":5}}')).not.toThrow()
  })
})
