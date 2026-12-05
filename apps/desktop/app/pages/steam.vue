<script setup lang="ts">
import {
  findWritableCollection,
  MARKS,
  type Mark,
  type MarkRule,
  type SteamClientStatus,
  type SyncGame,
  type SyncPreview,
  type SyncResult,
  type SyncRules,
  type VisibilityRule,
} from '@backlog-exorcist/core'
import { errorMessage, inDesktopApp, steamSync } from '~/lib/services'

const status = ref<SteamClientStatus | null>(null)
const preview = ref<SyncPreview | null>(null)
const result = ref<SyncResult | null>(null)
const busy = ref<'checking' | 'applying' | null>(null)
const error = ref<string | null>(null)
const rules = ref<SyncRules | null>(null)
const toast = useToast()

/** Check the connection and, when it's there, compute what would change. Only reads. */
async function check() {
  busy.value = 'checking'
  error.value = null
  try {
    status.value = await steamSync.status()
    preview.value = status.value.kind === 'ready' ? await steamSync.preview() : null
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = null
  }
}

async function apply() {
  if (!preview.value) return
  busy.value = 'applying'
  error.value = null
  try {
    result.value = await steamSync.apply(preview.value.plan)
    preview.value = await steamSync.preview()
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = null
  }
}

onMounted(async () => {
  if (!inDesktopApp) return
  rules.value = await steamSync.getRules().catch(() => null)
  await check()
})

// ---- rules -----------------------------------------------------------------
const markLabels: Record<Mark, string> = { keep: 'Keep', junk: 'Junk', 'play-next': 'Play next', completed: 'Completed' }
const visibilityItems = [
  { label: "Don't change", value: 'unchanged' },
  { label: 'Hide', value: 'hide' },
  { label: 'Unhide', value: 'unhide' },
] satisfies { label: string; value: VisibilityRule }[]

/** Steam collections games can be added to, plus names already used in the rules. */
const collectionNames = computed(() => {
  const names = new Set(
    (preview.value?.state.collections ?? [])
      .filter((c) => findWritableCollection([c], c.name) !== undefined)
      .map((c) => c.name),
  )
  for (const mark of MARKS) {
    const name = rules.value?.[mark].collection
    if (name) names.add(name)
  }
  return [...names].sort((a, b) => a.localeCompare(b))
})

/** Rules are saved right away; the preview follows. */
async function updateRule(mark: Mark, patch: Partial<MarkRule>) {
  if (!rules.value) return
  try {
    rules.value = await steamSync.saveRules({ ...rules.value, [mark]: { ...rules.value[mark], ...patch } })
    result.value = null
    if (status.value?.kind === 'ready') preview.value = await steamSync.preview()
  } catch (e) {
    toast.add({ title: 'Could not save the rule', description: errorMessage(e), color: 'error' })
  }
}

async function resetRules() {
  rules.value = await steamSync.resetRules()
  result.value = null
  if (status.value?.kind === 'ready') preview.value = await steamSync.preview()
}

interface Section {
  key: string
  title: string
  icon: string
  note?: string
  games: readonly SyncGame[]
}

const sections = computed<Section[]>(() => {
  const plan = preview.value?.plan
  if (!plan) return []
  return [
    { key: 'hide', title: 'Hide in Steam', icon: 'i-lucide-eye-off', games: plan.hide },
    { key: 'unhide', title: 'Unhide in Steam', icon: 'i-lucide-eye', games: plan.unhide },
    ...plan.collections.map((c) => ({
      key: `collection:${c.name}`,
      title: `Add to "${c.name}"`,
      icon: 'i-lucide-folder-plus',
      ...(c.existingId === null ? { note: 'New collection' } : {}),
      games: c.add,
    })),
  ].filter((s) => s.games.length > 0)
})

const launchCommand = '& "C:\\Program Files (x86)\\Steam\\steam.exe" -cef-enable-debugging'
</script>

<template>
  <div class="mx-auto flex w-full max-w-3xl flex-col gap-6">
    <UAlert
      v-if="!inDesktopApp"
      color="warning"
      variant="subtle"
      icon="i-lucide-monitor-x"
      title="Not running inside the desktop app"
      description="The connection to the Steam client runs on the Rust side. Start the app with `pnpm desktop`."
    />

    <UCard>
      <template #header>
        <div class="flex items-center justify-between gap-4">
          <h2 class="font-semibold">Steam client</h2>
          <div class="flex items-center gap-2">
            <UBadge v-if="status?.kind === 'ready'" color="success" variant="subtle" icon="i-lucide-plug-zap">Connected</UBadge>
            <UBadge v-else-if="status?.kind === 'unavailable'" color="neutral" variant="subtle">Not in debug mode</UBadge>
            <UBadge v-else-if="status?.kind === 'api-changed'" color="error" variant="subtle">Client changed</UBadge>
            <UButton
              icon="i-lucide-refresh-cw"
              color="neutral"
              variant="ghost"
              :loading="busy === 'checking'"
              :disabled="!inDesktopApp || busy !== null"
              @click="check"
            >
              Check again
            </UButton>
          </div>
        </div>
      </template>

      <div v-if="status?.kind === 'unavailable'" class="flex flex-col gap-3 text-sm">
        <p>
          Hiding games and filling collections happens in the running Steam client, which only accepts it in debug mode.
          Turn debug mode on just for this:
        </p>
        <ol class="list-inside list-decimal space-y-1">
          <li>Exit Steam completely (Steam → Exit, not just closing the window).</li>
          <li>
            Start it with the <code>-cef-enable-debugging</code> option, for example from PowerShell:
            <pre class="mt-1 overflow-x-auto rounded bg-elevated p-2 text-xs">{{ launchCommand }}</pre>
          </li>
          <li>Wait until the library has loaded, then click <em>Check again</em>.</li>
        </ol>
      </div>

      <UAlert
        v-else-if="status?.kind === 'api-changed'"
        color="error"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        title="A Steam update changed the client"
        :description="`The app can't write to Steam until it's updated. Missing: ${status.missing.join(', ')}`"
      />

      <UAlert
        v-else-if="status?.kind === 'ready'"
        color="warning"
        variant="subtle"
        icon="i-lucide-shield-alert"
        title="Debug mode is on"
        description="While it's on, other programs on this computer can control Steam. When you're done, exit Steam and start it normally."
      />

      <p v-else class="text-sm text-muted">Checking…</p>
    </UCard>

    <UCard v-if="rules">
      <template #header>
        <div class="flex items-center justify-between gap-4">
          <h2 class="font-semibold">What syncing does</h2>
          <UButton color="neutral" variant="ghost" icon="i-lucide-rotate-ccw" @click="resetRules">Restore defaults</UButton>
        </div>
      </template>
      <div class="grid grid-cols-[7rem_10rem_1fr] items-center gap-3 text-sm">
        <span class="text-muted">Games marked</span>
        <span class="text-muted">In Steam</span>
        <span class="text-muted">Add to collection</span>
        <template v-for="mark in MARKS" :key="mark">
          <span class="font-medium">{{ markLabels[mark] }}</span>
          <USelect
            :model-value="rules[mark].visibility"
            :items="visibilityItems"
            @update:model-value="(v) => updateRule(mark, { visibility: v })"
          />
          <UInputMenu
            :model-value="rules[mark].collection ?? undefined"
            :items="collectionNames"
            placeholder="None"
            create-item
            clear
            @update:model-value="(v) => updateRule(mark, { collection: v ?? null })"
            @create="(name) => updateRule(mark, { collection: name })"
            @clear="() => updateRule(mark, { collection: null })"
          />
        </template>
      </div>
      <p class="mt-3 text-xs text-muted">
        Collections that don't exist yet are created. Syncing only adds: it never removes games from collections and never touches unmarked games.
      </p>
    </UCard>

    <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Something went wrong" :description="error" />

    <UAlert
      v-if="result"
      :color="result.failures.length === 0 ? 'success' : 'warning'"
      variant="subtle"
      :icon="result.failures.length === 0 ? 'i-lucide-circle-check' : 'i-lucide-triangle-alert'"
      :title="`Applied ${result.applied} change${result.applied === 1 ? '' : 's'}`"
      :description="
        result.failures.length === 0
          ? 'Checked against Steam afterwards: everything is in place.'
          : `Steam didn't take ${result.failures.length}: ${result.failures.map((f) => `${f.game.name} (${f.change})`).join(', ')}`
      "
    />

    <UCard v-if="preview">
      <template #header>
        <div class="flex items-center justify-between gap-4">
          <h2 class="font-semibold">Changes from your marks</h2>
          <UButton
            v-if="preview.changes > 0"
            icon="i-lucide-folder-sync"
            :loading="busy === 'applying'"
            :disabled="busy !== null"
            @click="apply"
          >
            Apply {{ preview.changes }} change{{ preview.changes === 1 ? '' : 's' }}
          </UButton>
        </div>
      </template>

      <p v-if="preview.changes === 0" class="text-sm text-muted">Steam already matches your marks.</p>

      <div v-else class="flex flex-col gap-5">
        <p class="text-sm text-muted">
          Nothing is removed: games are only hidden, unhidden or added to collections, and every change can be undone in Steam.
        </p>
        <section v-for="s in sections" :key="s.key" class="flex flex-col gap-2">
          <h3 class="flex items-center gap-2 text-sm font-medium">
            <UIcon :name="s.icon" class="size-4" />
            {{ s.title }}
            <UBadge color="neutral" variant="subtle" size="sm">{{ s.games.length }}</UBadge>
            <span v-if="s.note" class="font-normal text-muted">· {{ s.note }}</span>
          </h3>
          <ul class="max-h-48 overflow-auto rounded border border-default px-3 py-2 text-sm">
            <li v-for="g in s.games" :key="g.appId">{{ g.name }}</li>
          </ul>
        </section>
      </div>

      <template v-if="preview.plan.skipped.length > 0" #footer>
        <ul class="list-inside list-disc text-sm text-muted">
          <li v-for="s in preview.plan.skipped" :key="s">{{ s }}</li>
        </ul>
      </template>
    </UCard>
  </div>
</template>
