<script setup lang="ts">
import {
  describeChange,
  describeEdit,
  type CollectionEdit,
  type PendingChange,
  type SyncGame,
  type SyncPreview,
  type SyncResult,
} from '@backlog-exorcist/core'
import { errorMessage, inDesktopApp, steamSync } from '~/lib/services'

/**
 * The outbox (ADR 0024): everything waiting for Steam, from every page. The connection to the
 * Steam client (debug mode, restarting it), the pending changes with where they come from, and the
 * review and apply against fresh state. Nothing is written without Apply.
 */
const preview = ref<SyncPreview | null>(null)
const result = ref<SyncResult | null>(null)
const busy = ref<'checking' | 'applying' | 'restarting' | null>(null)
const error = ref<string | null>(null)
const { view, load: loadLibrary } = useLibrary()
const { pending, edits, count, ready, reload, discard, discardEdits, clear, originOf, outboxOpen, steamStatus: status } = usePendingChanges()
const { ruleById } = useRules()

/** "Rule: Games marked Junk → hide", "Status: Playing"; nothing for changes you queued yourself. */
function originLabel(change: PendingChange): string | null {
  const origin = originOf(change)
  if (origin.kind === 'status') return `Status: ${origin.status}`
  if (origin.kind === 'rule') {
    const rule = ruleById(origin.ruleId)
    return rule ? `Rule: ${ruleSummary(rule)}` : 'Rule'
  }
  return null
}

/** Check the connection and, when it's there, diff the queue against fresh state. Only reads. */
async function check() {
  busy.value = 'checking'
  error.value = null
  try {
    status.value = await steamSync.status()
    preview.value = status.value.kind === 'ready' && count.value > 0 ? await steamSync.preview() : null
    // The preview stored a fresh snapshot.
    if (preview.value) await loadLibrary()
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
    await Promise.all([reload(), loadLibrary()])
    preview.value = count.value > 0 ? await steamSync.preview() : null
  } catch (e) {
    error.value = errorMessage(e)
  } finally {
    busy.value = null
  }
}

// A changed queue makes the preview stale.
watch(
  () => count.value,
  () => {
    preview.value = null
  },
)

// Every time it opens: the connection and the review are checked again.
watch(outboxOpen, async (open) => {
  if (!open || !inDesktopApp) return
  result.value = null
  if (!view.value) await loadLibrary()
  await ready()
  await check()
})

// ---- pending list --------------------------------------------------------
const names = computed(() => new Map((view.value?.entries ?? []).map((e) => [e.game.appId, e.game.name])))
const nameOf = (appId: number) => names.value.get(appId) ?? `App ${appId}`

interface PendingGroup {
  key: string
  title: string
  icon: string
  changes: PendingChange[]
}

const groups = computed<PendingGroup[]>(() => {
  const byKey = new Map<string, PendingGroup>()
  for (const change of pending.value) {
    const title = describeChange(change)
    const icon =
      change.kind === 'hidden'
        ? change.hidden
          ? 'i-lucide-eye-off'
          : 'i-lucide-eye'
        : change.member
          ? 'i-lucide-folder-plus'
          : 'i-lucide-folder-minus'
    const group = byKey.get(title) ?? { key: title, title: title.charAt(0).toUpperCase() + title.slice(1), icon, changes: [] }
    group.changes.push(change)
    byKey.set(title, group)
  }
  return [...byKey.values()]
})

async function clearAll() {
  await clear()
  result.value = null
}

const editIcon = (edit: CollectionEdit) =>
  edit.kind === 'create' ? 'i-lucide-folder-plus' : edit.kind === 'rename' ? 'i-lucide-folder-pen' : 'i-lucide-folder-x'
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Failures of the last apply, games and collection edits together. */
const failureText = computed(() =>
  result.value
    ? [
        ...result.value.failures.map((f) => `${f.game.name} (${describeChange(f.change)})`),
        ...result.value.editFailures.map((e) => describeEdit(e)),
      ]
    : [],
)

// ---- review --------------------------------------------------------------
interface Section {
  key: string
  title: string
  icon: string
  note?: string
  games: readonly SyncGame[]
  /** The queued change behind a game in this section, for discarding it. */
  change: (appId: number) => PendingChange
}

const sections = computed<Section[]>(() => {
  const plan = preview.value?.plan
  if (!plan) return []
  const all: Section[] = [
    { key: 'hide', title: 'Hide in Steam', icon: 'i-lucide-eye-off', games: plan.hide, change: (appId) => ({ kind: 'hidden', appId, hidden: true }) },
    { key: 'unhide', title: 'Unhide in Steam', icon: 'i-lucide-eye', games: plan.unhide, change: (appId) => ({ kind: 'hidden', appId, hidden: false }) },
    ...plan.collections.flatMap((c): Section[] => [
      {
        key: `add:${c.name}`,
        title: `Add to "${c.name}"`,
        icon: 'i-lucide-folder-plus',
        ...(c.existingId === null ? { note: 'New collection' } : {}),
        games: c.add,
        change: (appId) => ({ kind: 'collection', appId, collection: c.name, member: true }),
      },
      {
        key: `remove:${c.name}`,
        title: `Remove from "${c.name}"`,
        icon: 'i-lucide-folder-minus',
        games: c.remove,
        change: (appId) => ({ kind: 'collection', appId, collection: c.name, member: false }),
      },
    ]),
  ]
  return all.filter((s) => s.games.length > 0)
})

const launchCommand = '& "C:\\Program Files (x86)\\Steam\\steam.exe" -cef-enable-debugging'

// ---- restart -------------------------------------------------------------
/** Which restart the confirmation dialog asks about; null while it's closed. */
const restartAsk = ref<'debug' | 'normal' | null>(null)
const restartOpen = computed({
  get: () => restartAsk.value !== null,
  set: (open: boolean) => {
    if (!open) restartAsk.value = null
  },
})

async function restart() {
  const debug = restartAsk.value === 'debug'
  restartAsk.value = null
  busy.value = 'restarting'
  error.value = null
  try {
    status.value = await steamSync.restartSteam(debug)
  } catch (e) {
    error.value = errorMessage(e)
    status.value = await steamSync.status().catch(() => null)
  } finally {
    busy.value = null
  }
  if (status.value?.kind === 'ready') await check()
}
</script>

<template>
  <USlideover v-model:open="outboxOpen" title="Steam" description="Changes waiting for Steam, and the connection to it" :ui="{ content: 'sm:max-w-2xl' }">
    <template #body>
      <div class="flex flex-col gap-6">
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
                <UBadge v-else-if="status?.kind === 'loading'" color="neutral" variant="subtle">Loading</UBadge>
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

          <p v-if="busy === 'restarting'" class="flex items-center gap-2 text-sm">
            <UIcon name="i-lucide-loader-circle" class="size-4 animate-spin" />
            Restarting Steam… this can take a minute while it closes and loads your library.
          </p>

          <div v-else-if="status?.kind === 'unavailable'" class="flex flex-col gap-3 text-sm">
            <p>
              Reading from Steam and applying changes happens in the running Steam client, which only accepts it in debug mode.
              Changes can be queued without it. Turn debug mode on just for applying.
            </p>
            <div>
              <UButton icon="i-lucide-power" :disabled="!inDesktopApp || busy !== null" @click="restartAsk = 'debug'">
                Restart Steam in debug mode
              </UButton>
            </div>
            <UCollapsible>
              <UButton color="neutral" variant="link" trailing-icon="i-lucide-chevron-down" class="px-0">Or do it yourself</UButton>
              <template #content>
                <ol class="mt-2 list-inside list-decimal space-y-1">
                  <li>Exit Steam completely (Steam → Exit, not just closing the window).</li>
                  <li>
                    Start it with the <code>-cef-enable-debugging</code> option, for example from PowerShell:
                    <pre class="mt-1 overflow-x-auto rounded bg-elevated p-2 text-xs">{{ launchCommand }}</pre>
                  </li>
                  <li>Wait until the library has loaded, then click <em>Check again</em>.</li>
                </ol>
              </template>
            </UCollapsible>
          </div>

          <p v-else-if="status?.kind === 'loading'" class="text-sm">
            Steam is in debug mode but still loading your library. Wait until its library shows your collections, then click
            <em>Check again</em>.
          </p>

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
            description="While it's on, other programs on this computer can control Steam. When you're done, restart Steam normally."
            :actions="[
              { label: 'Restart Steam normally', icon: 'i-lucide-power', color: 'warning', variant: 'outline', disabled: busy !== null, onClick: () => (restartAsk = 'normal') },
            ]"
          />

          <p v-else class="text-sm text-muted">Checking…</p>

          <UModal
            v-model:open="restartOpen"
            :title="restartAsk === 'debug' ? 'Restart Steam in debug mode?' : 'Restart Steam normally?'"
            description="Steam closes, like Steam → Exit, and starts again. Close any game first: Steam may close it too. Downloads pause until it's back."
          >
            <template #footer>
              <div class="flex w-full justify-end gap-2">
                <UButton color="neutral" variant="ghost" @click="restartAsk = null">Cancel</UButton>
                <UButton icon="i-lucide-power" @click="restart">Restart Steam</UButton>
              </div>
            </template>
          </UModal>
        </UCard>

        <UAlert v-if="error" color="error" variant="subtle" icon="i-lucide-triangle-alert" title="Something went wrong" :description="error" />

        <UAlert
          v-if="result"
          :color="failureText.length === 0 ? 'success' : 'warning'"
          variant="subtle"
          :icon="failureText.length === 0 ? 'i-lucide-circle-check' : 'i-lucide-triangle-alert'"
          :title="`Applied ${result.applied} change${result.applied === 1 ? '' : 's'}`"
          :description="
            failureText.length === 0
              ? 'Checked against Steam afterwards: everything is in place.'
              : `Steam didn't take ${failureText.length}, so they stay queued: ${failureText.join(', ')}`
          "
        />

        <!-- Pending changes -->
        <UCard>
          <template #header>
            <div class="flex items-center justify-between gap-4">
              <h2 class="flex items-center gap-2 font-semibold">
                Pending changes
                <UBadge v-if="count > 0" color="primary" variant="subtle">{{ count }}</UBadge>
              </h2>
              <div class="flex items-center gap-2">
                <UButton v-if="count > 0" color="neutral" variant="ghost" icon="i-lucide-trash-2" :disabled="busy !== null" @click="clearAll">
                  Discard all
                </UButton>
                <UButton
                  v-if="preview && preview.changes > 0"
                  icon="i-lucide-folder-sync"
                  :loading="busy === 'applying'"
                  :disabled="busy !== null"
                  @click="apply"
                >
                  Apply {{ preview.changes }} change{{ preview.changes === 1 ? '' : 's' }}
                </UButton>
                <UButton
                  v-else-if="status?.kind === 'ready' && count > 0 && !preview"
                  icon="i-lucide-scan-search"
                  :loading="busy === 'checking'"
                  :disabled="busy !== null"
                  @click="check"
                >
                  Review against Steam
                </UButton>
              </div>
            </div>
          </template>

          <p v-if="count === 0" class="text-sm text-muted">
            Nothing waiting. Marks show up here when a rule reacts to them (Junk hides by default), and so do statuses, the
            <em>Steam</em> menu and collection edits on the Organize page.
          </p>

          <!-- Reviewed: what applying will actually write -->
          <div v-else-if="preview" class="flex flex-col gap-5">
            <p class="text-sm text-muted">
              Checked against Steam just now.
              <template v-if="preview.plan.done.length + preview.plan.doneEdits.length > 0">
                {{ preview.plan.done.length + preview.plan.doneEdits.length }} queued change{{
                  preview.plan.done.length + preview.plan.doneEdits.length === 1 ? ' is' : 's are'
                }}
                already in Steam and will be dropped.
              </template>
              Nothing is removed from your account; deleting a collection keeps its games.
            </p>
            <p v-if="preview.changes === 0" class="text-sm">Steam already has everything in the queue.</p>
            <section v-if="preview.plan.edits.length > 0" class="flex flex-col gap-2">
              <h3 class="flex items-center gap-2 text-sm font-medium">
                <UIcon name="i-lucide-folders" class="size-4" />
                Collections
                <UBadge color="neutral" variant="subtle" size="sm">{{ preview.plan.edits.length }}</UBadge>
                <span class="font-normal text-muted">· created and renamed first, deleted last</span>
              </h3>
              <ul class="rounded border border-default py-1 text-sm">
                <li v-for="e in preview.plan.edits" :key="describeEdit(e)" class="flex items-center justify-between gap-2 px-3">
                  <span class="flex items-center gap-2"><UIcon :name="editIcon(e)" class="size-4 text-muted" />{{ capitalize(describeEdit(e)) }}</span>
                  <UButton color="neutral" variant="ghost" size="xs" icon="i-lucide-x" :aria-label="`Discard: ${describeEdit(e)}`" @click="discardEdits([e])" />
                </li>
              </ul>
            </section>
            <section v-for="s in sections" :key="s.key" class="flex flex-col gap-2">
              <h3 class="flex items-center gap-2 text-sm font-medium">
                <UIcon :name="s.icon" class="size-4" />
                {{ s.title }}
                <UBadge color="neutral" variant="subtle" size="sm">{{ s.games.length }}</UBadge>
                <span v-if="s.note" class="font-normal text-muted">· {{ s.note }}</span>
              </h3>
              <ul class="max-h-48 overflow-auto rounded border border-default py-1 text-sm">
                <li v-for="g in s.games" :key="g.appId" class="flex items-center justify-between gap-2 px-3">
                  <span class="flex min-w-0 items-baseline gap-2">
                    <span class="truncate">{{ g.name }}</span>
                    <span v-if="originLabel(s.change(g.appId))" class="truncate text-xs text-muted">{{ originLabel(s.change(g.appId)) }}</span>
                  </span>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-lucide-x"
                    :aria-label="`Discard: ${g.name}, ${s.title}`"
                    @click="discard([s.change(g.appId)])"
                  />
                </li>
              </ul>
            </section>
            <div v-if="preview.plan.skipped.length + preview.plan.skippedEdits.length > 0" class="flex flex-col gap-1 text-sm">
              <h3 class="font-medium">Can't be applied</h3>
              <ul class="list-inside list-disc text-muted">
                <li v-for="s in preview.plan.skippedEdits" :key="describeEdit(s.edit)">
                  {{ capitalize(describeEdit(s.edit)) }}: {{ s.reason }}
                  <UButton color="neutral" variant="link" size="xs" @click="discardEdits([s.edit])">Discard</UButton>
                </li>
                <li v-for="s in preview.plan.skipped" :key="`${s.change.kind}:${s.game.appId}:${describeChange(s.change)}`">
                  {{ s.game.name }}: {{ s.reason }}
                  <UButton color="neutral" variant="link" size="xs" @click="discard([s.change])">Discard</UButton>
                </li>
              </ul>
            </div>
          </div>

          <!-- Not reviewed yet: the queue as it is -->
          <div v-else class="flex flex-col gap-5">
            <p v-if="status?.kind !== 'ready'" class="text-sm text-muted">
              To apply them, put Steam in debug mode (see above). They're kept until then. Discarding a rule's change keeps that game out
              of the rule while it still matches.
            </p>
            <section v-if="edits.length > 0" class="flex flex-col gap-2">
              <h3 class="flex items-center gap-2 text-sm font-medium">
                <UIcon name="i-lucide-folders" class="size-4" />
                Collections
                <UBadge color="neutral" variant="subtle" size="sm">{{ edits.length }}</UBadge>
              </h3>
              <ul class="rounded border border-default py-1 text-sm">
                <li v-for="e in edits" :key="describeEdit(e)" class="flex items-center justify-between gap-2 px-3">
                  <span class="flex items-center gap-2"><UIcon :name="editIcon(e)" class="size-4 text-muted" />{{ capitalize(describeEdit(e)) }}</span>
                  <UButton color="neutral" variant="ghost" size="xs" icon="i-lucide-x" :aria-label="`Discard: ${describeEdit(e)}`" @click="discardEdits([e])" />
                </li>
              </ul>
            </section>
            <section v-for="g in groups" :key="g.key" class="flex flex-col gap-2">
              <h3 class="flex items-center gap-2 text-sm font-medium">
                <UIcon :name="g.icon" class="size-4" />
                {{ g.title }}
                <UBadge color="neutral" variant="subtle" size="sm">{{ g.changes.length }}</UBadge>
              </h3>
              <ul class="max-h-48 overflow-auto rounded border border-default py-1 text-sm">
                <li v-for="c in g.changes" :key="`${c.appId}`" class="flex items-center justify-between gap-2 px-3">
                  <span class="flex min-w-0 items-baseline gap-2">
                    <span class="truncate">{{ nameOf(c.appId) }}</span>
                    <span v-if="originLabel(c)" class="truncate text-xs text-muted">{{ originLabel(c) }}</span>
                  </span>
                  <UButton
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-lucide-x"
                    :aria-label="`Discard: ${nameOf(c.appId)}, ${describeChange(c)}`"
                    @click="discard([c])"
                  />
                </li>
              </ul>
            </section>
          </div>
        </UCard>
      </div>
    </template>
  </USlideover>
</template>
