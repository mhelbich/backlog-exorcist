import type { BackupFiles } from '@backlog-exorcist/adapters/tauri'
import { applyBackup, createBackup, previewImport, type Backup, type KeyValueStorage } from '@backlog-exorcist/core'

/**
 * Backups of the user's decisions (ADR 0027) over this storage, and where their files go. A module
 * of its own: the demo's services use it too, and they can't import services.ts (which loads them).
 */
export function backupsFor(storage: KeyValueStorage, files: BackupFiles, appVersion: string) {
  return {
    create: (theme: unknown) => createBackup(storage, { appVersion, theme }),
    preview: (backup: Backup) => previewImport(storage, backup),
    apply: (backup: Backup) => applyBackup(storage, backup),
    files,
  }
}
