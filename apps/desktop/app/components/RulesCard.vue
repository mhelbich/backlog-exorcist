<script setup lang="ts">
import {
  APP_KINDS,
  isComplete,
  matchesAutomation,
  MARKS,
  newAutomation,
  VISIBILITY_RULES,
  type AppKind,
  type Automation,
  type Mark,
  type VisibilityRule,
} from '@backlog-exorcist/core'
import { kindLabels, markLabels, visibilityLabels } from '~/lib/labels'

/**
 * Rules (automations in the code) on the Organize page. Enabled rules apply continuously: what they
 * ask for shows up in the outbox as soon as a game matches (ADR 0023). There's no run button.
 */
const { view } = useLibrary()
const { items, reload: reloadPending, openOutbox } = usePendingChanges()
const { rules: automations, exceptions, save: saveRules, reset: resetRules, clearExceptions } = useRules()

// Status collections can't be removed from by a rule: the status group moves games between them (ADR 0025).
const { statuses } = useStatusGroup()
const statusNames = computed(() => new Set((statuses.value ?? []).map((s) => s.name)))

const markItems = MARKS.map((m) => ({ label: markLabels[m], value: m }))
const kindItems = APP_KINDS.map((k) => ({ label: kindLabels[k], value: k }))
const visibilityItems = VISIBILITY_RULES.map((v) => ({ label: visibilityLabels[v], value: v }))

/** Steam collections games can be added to, plus names the rules already use. */
const collectionNames = computed(() => {
  const names = new Set((view.value?.collections ?? []).filter((c) => c.writable).map((c) => c.name))
  for (const a of automations.value ?? []) {
    if (a.collection) names.add(a.collection)
    if (a.removeFrom) names.add(a.removeFrom)
  }
  return [...names].sort((a, b) => a.localeCompare(b))
})
/** Collections a rule may take games out of: not status collections. */
const removableNames = computed(() => collectionNames.value.filter((name) => !statusNames.value.has(name)))

/** Per rule: matching games, its changes waiting in the outbox, and its exceptions. */
const stats = computed(() => {
  const entries = view.value?.entries ?? []
  return new Map(
    (automations.value ?? []).map((a) => [
      a.id,
      {
        games: entries.filter((e) => matchesAutomation(e, a)).length,
        pending: items.value.filter((i) => i.origin.kind === 'rule' && i.origin.ruleId === a.id).length,
        exceptions: exceptions.value.filter((x) => x.ruleId === a.id).length,
      },
    ]),
  )
})

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function statsText(a: Automation): string {
  if (!isComplete(a)) return 'Needs a mark or kind and an action'
  const s = stats.value.get(a.id)
  if (!s) return ''
  if (!a.enabled) return `Off · ${plural(s.games, 'game')} match`
  return s.pending === 0 ? `${plural(s.games, 'game')}, nothing waiting` : `${plural(s.games, 'game')}, ${s.pending} waiting`
}

/** Stores the rules, then reads the pending list again: their changes come and go with them. */
async function save(next: Automation[]) {
  if (await saveRules(next)) await reloadPending()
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

const reset = () => resetRules()
const clear = (id: string) => clearExceptions(id)
</script>

<template>
  <UCard v-if="automations">
    <template #header>
      <div class="flex items-center justify-between gap-4">
        <h2 class="font-semibold">Rules</h2>
        <div class="flex items-center gap-2">
          <UButton color="neutral" variant="ghost" icon="i-lucide-rotate-ccw" @click="reset">Restore presets</UButton>
          <UButton color="neutral" variant="ghost" icon="i-lucide-plus" @click="add">Add</UButton>
        </div>
      </div>
    </template>

    <div class="flex flex-col gap-3">
      <p v-if="automations.length === 0" class="text-sm text-muted">No rules. Add one or restore the presets.</p>
      <div v-for="a in automations" :key="a.id" class="flex flex-col gap-2 rounded-md border border-default p-3" :class="{ 'opacity-60': !a.enabled }">
        <div class="flex items-center gap-3">
          <USwitch :model-value="a.enabled" :aria-label="a.enabled ? 'Disable' : 'Enable'" @update:model-value="(v) => update(a.id, { enabled: v })" />
          <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ ruleSummary(a) }}</span>
          <span class="text-xs" :class="isComplete(a) ? 'text-muted' : 'text-warning'">{{ statsText(a) }}</span>
          <UButton v-if="a.enabled && (stats.get(a.id)?.pending ?? 0) > 0" size="sm" variant="ghost" icon="i-lucide-folder-sync" @click="openOutbox">
            Review
          </UButton>
          <UTooltip
            v-if="(stats.get(a.id)?.exceptions ?? 0) > 0"
            text="Games whose change from this rule you discarded. They stay out while they still match; clearing lets the rule ask again."
          >
            <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-undo-2" @click="clear(a.id)">
              {{ plural(stats.get(a.id)?.exceptions ?? 0, 'exception') }}
            </UButton>
          </UTooltip>
          <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-trash-2" aria-label="Delete rule" @click="remove(a.id)" />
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
          <span />
          <span />
          <UInputMenu
            :model-value="a.removeFrom ?? undefined"
            :items="removableNames"
            placeholder="Remove from no collection"
            create-item
            clear
            @update:model-value="(v: string | null) => update(a.id, { removeFrom: v ?? null })"
            @create="(name: string) => update(a.id, { removeFrom: name })"
            @clear="() => update(a.id, { removeFrom: null })"
          />
        </div>
      </div>
    </div>
    <p class="mt-3 text-xs text-muted">
      Enabled rules apply as soon as a game matches: their changes wait in the Steam outbox until you review and apply them, and
      unmarking a game takes them back. A game matches when it fits every condition that's set; within one, any of the picked values
      fits. Rules take games out of a collection only when it's named under “Remove from”, never out of play statuses. Kinds come from the last read from Steam, and where two rules disagree, the
      lower one wins.
    </p>
  </UCard>
</template>
