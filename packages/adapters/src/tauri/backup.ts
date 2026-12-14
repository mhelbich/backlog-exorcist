import { defaultInvoke, type Invoke } from './invoke.ts'

/**
 * Backup files (ADR 0027). Rust shows the system's save and open dialogs and writes only text that
 * is a backup of this app; JS never names a path.
 */
export function createTauriBackupFiles(invoke: Invoke = defaultInvoke) {
  return {
    /** Saves where the user picks; false when they cancelled. */
    save: (contents: string, fileName: string) => invoke<boolean>('backup_save', { contents, fileName }),
    /** The text of a file the user picks; null when they cancelled. */
    open: () => invoke<string | null>('backup_open'),
    /** Today's automatic backup (date YYYY-MM-DD) unless nothing changed; keeps seven. */
    auto: (contents: string, date: string) => invoke<boolean>('backup_auto', { contents, date }),
  }
}

export type BackupFiles = ReturnType<typeof createTauriBackupFiles>
