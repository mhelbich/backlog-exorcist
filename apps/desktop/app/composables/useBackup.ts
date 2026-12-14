import { readBackup, type Backup, type ImportPreview } from '@backlog-exorcist/core'
import { activityLog, backup, demoMode, inDesktopApp, library } from '~/lib/services'

/**
 * Export, import and the daily automatic backup of the user's decisions (ADR 0027): marks, the
 * status group, rules, pending changes, the profile and the theme. Import replaces, after a preview.
 */
let autoDone = false

/** Today in local time, YYYY-MM-DD: the date in backup file names. */
function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function markedCount(): Promise<number> {
  return (await library.getLibrary())?.entries.filter((e) => e.mark !== null).length ?? 0
}

export function useBackup() {
  const theme = useTheme()

  return {
    /** Saves a backup where the user picks; false when they cancelled. */
    async exportNow(): Promise<boolean> {
      const saved = await backup.files.save(await backup.create(theme.snapshot()), `backlog-exorcist-backup-${today()}.json`)
      if (saved) await activityLog.record({ kind: 'backup', action: 'export', marks: await markedCount() })
      return saved
    },

    /** Lets the user pick a backup and previews it; null when they cancelled. Throws BackupError for a file that isn't one. */
    async pick(): Promise<{ backup: Backup; preview: ImportPreview } | null> {
      const text = await backup.files.open()
      if (text === null) return null
      const picked = readBackup(text)
      return { backup: picked, preview: await backup.preview(picked) }
    },

    /** Replaces the decisions with the backup's, restores its theme and reloads the app. */
    async importNow(picked: Backup, preview: ImportPreview): Promise<void> {
      await backup.apply(picked)
      theme.restore(picked.theme)
      await activityLog.record({ kind: 'backup', action: 'import', marks: preview.backup.marks.size })
      reloadNuxtApp()
    },

    /** Once per start: today's automatic backup, unless nothing changed since the last one. */
    async autoBackup(): Promise<void> {
      if (autoDone || !inDesktopApp || demoMode) return
      autoDone = true
      try {
        if (await backup.files.auto(await backup.create(theme.snapshot()), today())) {
          await activityLog.record({ kind: 'backup', action: 'auto', marks: await markedCount() })
        }
      } catch (e) {
        await activityLog.record({ kind: 'error', area: 'library', message: `Automatic backup: ${e instanceof Error ? e.message : String(e)}` })
      }
    },
  }
}
