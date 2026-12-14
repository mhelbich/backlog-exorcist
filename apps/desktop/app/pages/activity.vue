<script setup lang="ts">
import { describeChange, type ActivityEntry, type AppliedChange } from '@backlog-exorcist/core'
import { describeDone, markLabels } from '~/lib/labels'

/**
 * What the app did and when: changes applied to Steam with where they came from, syncs, marks,
 * rule and status edits, errors. Kept for 90 days. "Copy for a bug report" builds a scrubbed block
 * for a GitHub issue. Reached from About and the search, not the navigation.
 */
const route = useRoute()
const toast = useToast()
const { entries, load, clear, report } = useActivity()
const { originLabel } = useRules()

type Filter = 'all' | 'steam' | 'sync' | 'marks' | 'settings' | 'errors'
const filter = ref<Filter>('all')
const FILTERS: { value: Filter; label: string; kinds: readonly ActivityEntry['kind'][] }[] = [
  { value: 'all', label: 'All', kinds: [] },
  { value: 'steam', label: 'Steam changes', kinds: ['apply'] },
  { value: 'sync', label: 'Syncs', kinds: ['sync'] },
  { value: 'marks', label: 'Marks', kinds: ['marks'] },
  { value: 'settings', label: 'Rules, statuses, backups', kinds: ['rules', 'status-group', 'backup'] },
  { value: 'errors', label: 'Errors', kinds: ['error'] },
]

onMounted(async () => {
  await load()
  // From the error toast: straight to the report.
  if (route.query['report'] !== undefined) await openReport()
})

const shown = computed(() => {
  const kinds = FILTERS.find((f) => f.value === filter.value)?.kinds ?? []
  return [...entries.value].reverse().filter((e) => kinds.length === 0 || kinds.includes(e.kind))
})

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const days = computed(() => {
  const groups = new Map<string, ActivityEntry[]>()
  for (const e of shown.value) {
    const day = dayFormat.format(e.at)
    groups.set(day, [...(groups.get(day) ?? []), e])
  }
  return [...groups].map(([day, list]) => ({ day, list }))
})

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const AREAS: Record<string, string> = {
  library: 'Loading the library',
  steam: 'Reading Steam',
  store: 'Store data',
  achievements: 'Achievements',
  ownership: 'Licenses',
  apply: 'Applying to Steam',
  interface: 'The interface',
}

function describe(e: ActivityEntry): { icon: string; title: string; tone?: 'error' | 'warning' } {
  switch (e.kind) {
    case 'apply':
      return {
        icon: 'i-lucide-folder-sync',
        title: `Applied ${plural(e.changes.length + e.edits.length, 'change')} to Steam${e.failed.length + e.failedEdits.length > 0 ? `, ${e.failed.length + e.failedEdits.length} not taken` : ''}`,
        ...(e.failed.length + e.failedEdits.length > 0 ? { tone: 'warning' as const } : {}),
      }
    case 'sync':
      return e.source === 'library'
        ? { icon: 'i-lucide-library', title: `Loaded ${plural(e.count, 'game')} from Steam (${(e.ms / 1000).toFixed(1)} s)` }
        : { icon: 'i-lucide-refresh-cw', title: `Read ${plural(e.count, 'app')} from the Steam client (${(e.ms / 1000).toFixed(1)} s)` }
    case 'marks':
      return e.mark === null
        ? { icon: 'i-lucide-eraser', title: `Cleared the mark on ${plural(e.games.length, 'game')}` }
        : { icon: e.mark === 'junk' ? 'i-lucide-ghost' : 'i-lucide-heart', title: `Marked ${plural(e.games.length, 'game')} ${markLabels[e.mark]}` }
    case 'rules':
      return { icon: 'i-lucide-workflow', title: `Rules saved (${e.count})` }
    case 'status-group':
      return e.names === null
        ? { icon: 'i-lucide-list-checks', title: 'Play status group removed' }
        : { icon: 'i-lucide-list-checks', title: `Play status set up: ${e.names.join(', ')}` }
    case 'backup':
      return {
        icon: e.action === 'import' ? 'i-lucide-upload' : 'i-lucide-download',
        title: e.action === 'import' ? `Imported a backup (${plural(e.marks, 'mark')})` : e.action === 'export' ? `Exported a backup (${plural(e.marks, 'mark')})` : `Automatic backup (${plural(e.marks, 'mark')})`,
      }
    case 'error':
      return { icon: 'i-lucide-triangle-alert', title: `${AREAS[e.area] ?? e.area}: ${e.message}`, tone: 'error' }
  }
}

const changeText = (c: AppliedChange) => {
  const origin = originLabel(c.origin)
  return `${describeDone(c.change)}${origin ? ` · ${origin}` : ''}`
}

// ---- bug report ------------------------------------------------------------
const reportOpen = ref(false)
const reportText = ref('')
async function openReport() {
  reportText.value = await report()
  reportOpen.value = true
}
async function copyReport() {
  await navigator.clipboard.writeText(reportText.value)
  toast.add({ title: 'Copied', description: 'Paste it into a new issue on GitHub.', color: 'success' })
}

const clearOpen = ref(false)
async function confirmClear() {
  clearOpen.value = false
  await clear()
}
</script>

<template>
  <PagePanel id="activity" title="Activity" icon="i-lucide-history">
    <template #actions>
      <UButton icon="i-lucide-bug" color="neutral" variant="outline" @click="openReport">Copy for a bug report</UButton>
      <UButton icon="i-lucide-trash-2" color="neutral" variant="ghost" :disabled="entries.length === 0" @click="clearOpen = true">Clear</UButton>
    </template>

    <div class="mx-auto flex max-w-3xl flex-col gap-6 pb-8">
      <p class="text-sm text-muted">
        What the app did and when: changes applied to Steam and where they came from, syncs, marks, rules and errors. Kept on this
        computer for 90 days.
      </p>

      <div class="flex flex-wrap gap-1.5">
        <UButton
          v-for="f in FILTERS"
          :key="f.value"
          size="xs"
          :color="filter === f.value ? 'primary' : 'neutral'"
          :variant="filter === f.value ? 'soft' : 'ghost'"
          @click="filter = f.value"
        >
          {{ f.label }}
        </UButton>
      </div>

      <p v-if="shown.length === 0" class="text-sm text-muted">Nothing recorded yet.</p>

      <section v-for="d in days" :key="d.day" class="flex flex-col gap-2">
        <h2 class="text-sm font-semibold text-toned">{{ d.day }}</h2>
        <ul class="flex flex-col divide-y divide-default rounded-lg ring ring-default">
          <li v-for="(e, i) in d.list" :key="`${e.at.getTime()}-${i}`" class="px-4 py-2.5">
            <UCollapsible v-if="e.kind === 'apply' || e.kind === 'marks'" :unmount-on-hide="false">
              <button type="button" class="flex w-full items-start gap-3 text-left text-sm">
                <span class="w-12 shrink-0 tabular-nums text-muted">{{ timeFormat.format(e.at) }}</span>
                <UIcon :name="describe(e).icon" class="mt-0.5 size-4 shrink-0" :class="describe(e).tone === 'warning' ? 'text-warning' : 'text-muted'" />
                <span class="flex-1">{{ describe(e).title }}</span>
                <UIcon name="i-lucide-chevron-down" class="mt-0.5 size-4 shrink-0 text-muted" />
              </button>
              <template #content>
                <ul v-if="e.kind === 'apply'" class="mt-2 ml-[4.25rem] flex flex-col gap-1 text-sm">
                  <li v-for="c in e.changes" :key="`ok-${c.appId}-${describeChange(c.change)}`">
                    <span class="font-medium">{{ c.name }}</span> <span class="text-muted">{{ changeText(c) }}</span>
                  </li>
                  <li v-for="edit in e.edits" :key="`edit-${edit}`" class="text-muted">{{ edit }}</li>
                  <li v-for="c in e.failed" :key="`failed-${c.appId}-${describeChange(c.change)}`" class="text-warning">
                    <span class="font-medium">{{ c.name }}</span> {{ changeText(c) }}: Steam didn't take it
                  </li>
                  <li v-for="edit in e.failedEdits" :key="`failed-edit-${edit}`" class="text-warning">{{ edit }}: Steam didn't take it</li>
                </ul>
                <p v-else-if="e.kind === 'marks'" class="mt-2 ml-[4.25rem] text-sm text-muted">
                  {{ e.games.map((g) => g.name).join(', ') }}
                </p>
              </template>
            </UCollapsible>
            <div v-else class="flex items-start gap-3 text-sm">
              <span class="w-12 shrink-0 tabular-nums text-muted">{{ timeFormat.format(e.at) }}</span>
              <UIcon :name="describe(e).icon" class="mt-0.5 size-4 shrink-0" :class="describe(e).tone === 'error' ? 'text-error' : 'text-muted'" />
              <span class="flex-1" :class="describe(e).tone === 'error' ? 'text-error' : ''">{{ describe(e).title }}</span>
            </div>
          </li>
        </ul>
      </section>
    </div>

    <UModal
      v-model:open="reportOpen"
      title="Copy for a bug report"
      description="Version, platform, Steam client state, sizes and recent errors. No API key, no request URLs, no SteamID, no user names. Check it before you share it."
      :ui="{ content: 'sm:max-w-2xl' }"
    >
      <template #body>
        <pre class="max-h-96 overflow-auto rounded bg-elevated p-3 text-xs whitespace-pre-wrap">{{ reportText }}</pre>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="reportOpen = false">Close</UButton>
          <UButton icon="i-lucide-copy" @click="copyReport">Copy</UButton>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="clearOpen" title="Clear the activity?" description="Everything recorded so far is deleted. Your library, marks and Steam stay as they are.">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="clearOpen = false">Cancel</UButton>
          <UButton color="error" @click="confirmClear">Clear</UButton>
        </div>
      </template>
    </UModal>
  </PagePanel>
</template>
