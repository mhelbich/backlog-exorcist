<script setup lang="ts">
import { BackupError, type Backup, type ImportPreview } from '@backlog-exorcist/core'
import { demoMode, errorMessage, inDesktopApp, openAppDataFolder } from '~/lib/services'

/**
 * Backups in Settings (ADR 0027): export to a file, import with a preview of what changes, and the
 * daily automatic copies in the data folder.
 */
const toast = useToast()
const { exportNow, pick, importNow } = useBackup()
const busy = ref<'export' | 'import' | null>(null)
const picked = ref<{ backup: Backup; preview: ImportPreview } | null>(null)

async function doExport() {
  busy.value = 'export'
  try {
    if (await exportNow()) toast.add({ title: 'Backup saved', color: 'success', icon: 'i-lucide-circle-check' })
  } catch (e) {
    toast.add({ title: 'Could not save the backup', description: errorMessage(e), color: 'error' })
  } finally {
    busy.value = null
  }
}

async function doPick() {
  busy.value = 'import'
  try {
    picked.value = await pick()
  } catch (e) {
    toast.add({ title: e instanceof BackupError ? 'Not a usable backup' : 'Could not read the file', description: errorMessage(e), color: 'error' })
  } finally {
    busy.value = null
  }
}

async function doImport() {
  const p = picked.value
  if (!p) return
  picked.value = null
  busy.value = 'import'
  try {
    await importNow(p.backup, p.preview)
  } catch (e) {
    toast.add({ title: 'Could not import the backup', description: errorMessage(e), color: 'error' })
    busy.value = null
  }
}

const open = computed({
  get: () => picked.value !== null,
  set: (value: boolean) => {
    if (!value) picked.value = null
  },
})

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** One line per part: what the backup holds, and how that differs from now. */
const lines = computed(() => {
  const p = picked.value?.preview
  if (!p) return []
  const { added, changed, removed } = p.marks
  const markChanges = [added > 0 ? `${added} new` : null, changed > 0 ? `${changed} different` : null, removed > 0 ? `${removed} removed` : null].filter(Boolean)
  return [
    { icon: 'i-lucide-heart', text: `${plural(p.backup.marks.size, 'mark')}`, note: markChanges.length > 0 ? markChanges.join(', ') : 'the same as now' },
    {
      icon: 'i-lucide-list-checks',
      text: p.backup.statuses === null ? 'No play status group' : `Play status: ${p.backup.statuses.join(', ')}`,
      note: JSON.stringify(p.backup.statuses) === JSON.stringify(p.current.statuses) ? 'the same as now' : 'different from now',
    },
    { icon: 'i-lucide-workflow', text: `${plural(p.backup.rules, 'rule')}, ${plural(p.backup.exceptions, 'exception')}`, note: `now ${p.current.rules} and ${p.current.exceptions}` },
    { icon: 'i-lucide-folder-sync', text: `${plural(p.backup.pending + p.backup.edits, 'pending change')}`, note: `now ${p.current.pending + p.current.edits}` },
    { icon: 'i-lucide-user', text: p.backup.profile === null ? 'No profile' : 'A Steam profile', note: p.profileChanges ? 'a different one than now' : 'the same as now' },
  ]
})
</script>

<template>
  <UCard>
    <template #header>
      <h2 class="font-semibold">Backup</h2>
    </template>
    <div class="flex flex-col gap-3 text-sm">
      <p class="text-muted">
        Your marks, play statuses, rules, pending changes, profile and theme: what Steam doesn't know and a sync can't bring back. The API
        key isn't included; your library, store data and achievements are fetched again.
      </p>
      <div class="flex flex-wrap gap-2">
        <UButton icon="i-lucide-download" :loading="busy === 'export'" :disabled="!inDesktopApp || busy !== null" @click="doExport">Export…</UButton>
        <UButton icon="i-lucide-upload" color="neutral" variant="outline" :loading="busy === 'import'" :disabled="!inDesktopApp || demoMode || busy !== null" @click="doPick">
          Import…
        </UButton>
      </div>
      <p class="flex flex-wrap items-center gap-x-2 text-muted">
        The app also keeps a copy each day something changed, the newest seven, in the backups folder of its data folder.
        <ULink class="text-primary" :class="!inDesktopApp ? 'pointer-events-none opacity-50' : ''" @click="openAppDataFolder()">Open the data folder</ULink>
      </p>
    </div>

    <UModal
      v-model:open="open"
      title="Import this backup?"
      :description="picked ? `Made ${dateFormat.format(picked.backup.createdAt)} by version ${picked.backup.appVersion}. It replaces what's in the app now; Steam isn't touched.` : ''"
    >
      <template #body>
        <ul class="flex flex-col gap-2.5 text-sm">
          <li v-for="l in lines" :key="l.icon" class="flex items-start gap-3">
            <UIcon :name="l.icon" class="mt-0.5 size-4 shrink-0 text-muted" />
            <span class="flex-1">{{ l.text }} <span class="text-muted">· {{ l.note }}</span></span>
          </li>
        </ul>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="open = false">Cancel</UButton>
          <UButton icon="i-lucide-upload" @click="doImport">Replace and import</UButton>
        </div>
      </template>
    </UModal>
  </UCard>
</template>
