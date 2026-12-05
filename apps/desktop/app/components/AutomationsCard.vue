<script setup lang="ts">
import {
  APP_KINDS,
  isComplete,
  MARKS,
  newAutomation,
  previewAutomation,
  VISIBILITY_RULES,
  type AppKind,
  type Automation,
  type AutomationPreview,
  type Mark,
  type VisibilityRule,
} from '@backlog-exorcist/core'
import { kindLabels, markLabels, visibilityLabels } from '~/lib/labels'
import { errorMessage, steamSync } from '~/lib/services'

const toast = useToast()
const { view } = useLibrary()
const { pending, runAutomations } = usePendingChanges()
const automations = ref<Automation[] | null>(null)

onMounted(async () => {
  automations.value = await steamSync.getAutomations().catch(() => null)
})

const markItems = MARKS.map((m) => ({ label: markLabels[m], value: m }))
const kindItems = APP_KINDS.map((k) => ({ label: kindLabels[k], value: k }))
const visibilityItems = VISIBILITY_RULES.map((v) => ({ label: visibilityLabels[v], value: v }))

/** Steam collections games can be added to, plus names the automations already use. */
const collectionNames = computed(() => {
  const names = new Set((view.value?.collections ?? []).filter((c) => c.writable).map((c) => c.name))
  for (const a of automations.value ?? []) if (a.collection) names.add(a.collection)
  return [...names].sort((a, b) => a.localeCompare(b))
})

const previews = computed(() => {
  const entries = view.value?.entries ?? []
  return new Map<string, AutomationPreview>((automations.value ?? []).map((a) => [a.id, previewAutomation(entries, a, pending.value)]))
})

const or = (words: string[]) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`)

/** "Playtest or Test server marked Junk → hide and add to "Junk"". */
function summary(a: Automation): string {
  const who = a.kinds.length > 0 ? or(a.kinds.map((k) => kindLabels[k])) : 'Games'
  const marked = a.marks.length > 0 ? ` marked ${or(a.marks.map((m) => markLabels[m]))}` : ''
  const actions = [
    ...(a.visibility === 'unchanged' ? [] : [a.visibility]),
    ...(a.collection === null ? [] : [`add to "${a.collection}"`]),
  ]
  return `${who}${marked} → ${actions.length > 0 ? actions.join(' and ') : '…'}`
}

function previewText(a: Automation): string {
  if (!isComplete(a)) return 'Needs a mark or kind and an action'
  const p = previews.value.get(a.id)
  if (!p) return ''
  const games = `${p.games} game${p.games === 1 ? '' : 's'}`
  return p.changes === 0 ? `${games}, nothing new` : `${games}, ${p.changes} new change${p.changes === 1 ? '' : 's'}`
}

/** Shows the edit at once and stores it; a rejected edit reloads what's stored. */
async function save(next: Automation[]) {
  automations.value = next
  try {
    automations.value = await steamSync.saveAutomations(next)
  } catch (e) {
    toast.add({ title: 'Could not save the automation', description: errorMessage(e), color: 'error' })
    automations.value = await steamSync.getAutomations().catch(() => null)
  }
}

function update(id: string, patch: Partial<Automation>) {
  if (automations.value) void save(automations.value.map((a) => (a.id === id ? { ...a, ...patch } : a)))
}

function remove(id: string) {
  if (automations.value) void save(automations.value.filter((a) => a.id !== id))
}

function add() {
  if (automations.value) void save([...automations.value, newAutomation()])
}

async function reset() {
  automations.value = await steamSync.resetAutomations()
}

async function run(ids?: string[]) {
  const added = await runAutomations(ids)
  if (added === null) return
  toast.add({
    title: added === 0 ? 'Nothing new to queue' : `Queued ${added} change${added === 1 ? '' : 's'}`,
    description: added === 0 ? 'Steam (as last read) or the queue already has what they ask for.' : 'Review them above, then apply.',
    color: added === 0 ? 'neutral' : 'success',
  })
}

const anyEnabled = computed(() => (automations.value ?? []).some((a) => a.enabled && isComplete(a)))
</script>

<template>
  <UCard v-if="automations">
    <template #header>
      <div class="flex items-center justify-between gap-4">
        <h2 class="font-semibold">Automations</h2>
        <div class="flex items-center gap-2">
          <UButton color="neutral" variant="ghost" icon="i-lucide-rotate-ccw" @click="reset">Restore presets</UButton>
          <UButton color="neutral" variant="ghost" icon="i-lucide-plus" @click="add">Add</UButton>
          <UButton icon="i-lucide-list-plus" :disabled="!view || !anyEnabled" @click="run()">Queue enabled</UButton>
        </div>
      </div>
    </template>

    <div class="flex flex-col gap-3">
      <p v-if="automations.length === 0" class="text-sm text-muted">No automations. Add one or restore the presets.</p>
      <div v-for="a in automations" :key="a.id" class="flex flex-col gap-2 rounded-md border border-default p-3" :class="{ 'opacity-60': !a.enabled }">
        <div class="flex items-center gap-3">
          <USwitch :model-value="a.enabled" :aria-label="a.enabled ? 'Disable' : 'Enable'" @update:model-value="(v) => update(a.id, { enabled: v })" />
          <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ summary(a) }}</span>
          <span class="text-xs" :class="isComplete(a) ? 'text-muted' : 'text-warning'">{{ previewText(a) }}</span>
          <UButton
            size="sm"
            variant="ghost"
            icon="i-lucide-list-plus"
            :disabled="!view || !isComplete(a) || previews.get(a.id)?.changes === 0"
            @click="run([a.id])"
          >
            Queue
          </UButton>
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-trash-2" aria-label="Delete automation" @click="remove(a.id)" />
        </div>
        <div class="grid grid-cols-[3rem_1fr_1fr] items-center gap-2 text-sm">
          <span class="text-muted">When</span>
          <USelectMenu
            :model-value="[...a.marks]"
            :items="markItems"
            value-key="value"
            multiple
            placeholder="Any mark"
            @update:model-value="(v: Mark[]) => update(a.id, { marks: v })"
          />
          <USelectMenu
            :model-value="[...a.kinds]"
            :items="kindItems"
            value-key="value"
            multiple
            placeholder="Any kind"
            @update:model-value="(v: AppKind[]) => update(a.id, { kinds: v })"
          />
          <span class="text-muted">Then</span>
          <USelect
            :model-value="a.visibility"
            :items="visibilityItems"
            @update:model-value="(v: VisibilityRule) => update(a.id, { visibility: v })"
          />
          <UInputMenu
            :model-value="a.collection ?? undefined"
            :items="collectionNames"
            placeholder="Add to no collection"
            create-item
            clear
            @update:model-value="(v: string | null) => update(a.id, { collection: v ?? null })"
            @create="(name: string) => update(a.id, { collection: name })"
            @clear="() => update(a.id, { collection: null })"
          />
        </div>
      </div>
    </div>
    <p class="mt-3 text-xs text-muted">
      A game matches when it fits every condition that's set; within one, any of the picked values fits. Queuing adds pending
      changes only: nothing reaches Steam until you review and apply them above. Automations never take games out of collections.
      Kinds come from the last read from Steam, and where two automations disagree, the lower one wins.
    </p>
  </UCard>
</template>
