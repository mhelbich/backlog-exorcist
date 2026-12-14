<script setup lang="ts">
import { lastSteamChange, type GameAchievements, type LibraryEntry, type Mark } from '@backlog-exorcist/core'
import type { DropdownMenuItem } from '@nuxt/ui'
import { describeDone, kindLabels } from '~/lib/labels'
import type { Row } from '~/lib/library-row'
import { errorMessage, library } from '~/lib/services'
import { dotClass } from '~/composables/useStatusGroup'
import { ACQUISITION_LABELS, JUNK_COLORS, JUNK_LABELS } from '~/composables/useLibraryViews'

/**
 * Everything about one game: hero art, facts and scores, your triage (mark, collections, hidden),
 * and its achievements by set. Opened from the library's cover, name, row menu or Achievements cell,
 * and used by triage, which adds its progress and keys through the slots.
 */
const props = defineProps<{
  entry: LibraryEntry | null
  /** The same game as a table row: mark and queued Steam changes. */
  row: Row | null
  /** Hide/unhide and collections, as the library's Steam menu builds them for this game. */
  steamMenu: DropdownMenuItem[][]
  /** Set the play status, as the library builds it for this game. */
  statusMenu: DropdownMenuItem[][]
  /** Triage: a click outside or Esc doesn't close it; the close button still does. */
  locked?: boolean
}>()
const emit = defineEmits<{ mark: [mark: Mark | null]; openInSteam: [] }>()
const open = defineModel<boolean>('open', { required: true })
const tab = defineModel<'overview' | 'achievements'>('tab', { default: 'overview' })

// What a mark makes the enabled rules do in Steam ("hides in Steam"), shown on its button (ADR 0023).
const { consequence } = useRules()
const sentence = (text: string | null) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '')

const MARKS: { mark: Mark; label: string; icon: string; color: 'success' | 'error' }[] = [
  { mark: 'keep', label: 'Keep', icon: 'i-lucide-heart', color: 'success' },
  { mark: 'junk', label: 'Junk', icon: 'i-lucide-ghost', color: 'error' },
]

// Achievements load when the game opens; switching games while open loads the new one.
const achievements = ref<GameAchievements | null>(null)
const achievementsError = ref<string | null>(null)
watch(
  () => [open.value, props.entry?.game.appId] as const,
  async ([isOpen, appId]) => {
    if (!isOpen || appId === undefined) return
    achievements.value = null
    achievementsError.value = null
    try {
      const data = await library.getAchievements(appId)
      if (props.entry?.game.appId === appId) achievements.value = data
    } catch (e) {
      achievementsError.value = errorMessage(e)
    }
  },
  { immediate: true },
)

const tabs = computed(() => [
  { label: 'Overview', value: 'overview', icon: 'i-lucide-info' },
  ...(props.entry?.achievements ? [{ label: 'Achievements', value: 'achievements', icon: 'i-lucide-medal' }] : []),
])
const activeTab = computed({ get: () => tab.value, set: (value: string | number) => (tab.value = value === 'achievements' ? 'achievements' : 'overview') })

const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const hours = (minutes: number) => (minutes === 0 ? '—' : `${(minutes / 60).toLocaleString(undefined, { maximumFractionDigits: 1 })} h`)

// Width: drag the left edge, remembered across sessions; the default is the former 42rem. The panel
// reads it from a CSS variable, since the slideover takes classes, not a style.
const WIDTH_KEY = 'bx.details.width.v1'
const MIN_WIDTH = 480
const storedWidth = Number(localStorage.getItem(WIDTH_KEY))
const width = ref<number | null>(Number.isFinite(storedWidth) && storedWidth >= MIN_WIDTH ? storedWidth : null)
/** Leave some of the library visible. */
const clampWidth = (px: number) => Math.max(MIN_WIDTH, Math.min(px, window.innerWidth - 240))
watchEffect(() => document.documentElement.style.setProperty('--bx-details-width', width.value === null ? '42rem' : `${clampWidth(width.value)}px`))
function startResize(e: PointerEvent) {
  const handle = e.currentTarget as HTMLElement
  handle.setPointerCapture(e.pointerId)
  const move = (ev: PointerEvent) => (width.value = clampWidth(window.innerWidth - ev.clientX))
  const up = () => {
    handle.removeEventListener('pointermove', move)
    handle.removeEventListener('pointerup', up)
    if (width.value !== null) localStorage.setItem(WIDTH_KEY, String(Math.round(width.value)))
  }
  handle.addEventListener('pointermove', move)
  handle.addEventListener('pointerup', up)
}
function resetWidth() {
  width.value = null
  localStorage.removeItem(WIDTH_KEY)
}

// The gallery moves beside the panel, into the space over the dimmed library, when the window has
// room for it there; otherwise it stays at the top of the Overview.
const STAGE_MIN = 560
const viewportWidth = ref(window.innerWidth)
const onResize = () => (viewportWidth.value = window.innerWidth)
onMounted(() => window.addEventListener('resize', onResize))
onBeforeUnmount(() => window.removeEventListener('resize', onResize))
const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
const stageWidth = computed(() => viewportWidth.value - (width.value === null ? 42 * remPx : clampWidth(width.value)))
const mediaBeside = computed(() => stageWidth.value >= STAGE_MIN)

const subtitle = computed(() => {
  const e = props.entry
  if (!e) return ''
  const by = e.store?.developers.slice(0, 2).join(', ')
  const year = e.store?.releasedAt?.getFullYear()
  const kind = e.steam && e.steam.kind !== 'game' ? kindLabels[e.steam.kind] : null
  return [kind, by, year].filter(Boolean).join(' · ')
})

/** The numbers at a glance; empty ones are left out. */
const facts = computed(() => {
  const e = props.entry
  if (!e) return []
  const out: { label: string; value: string; icon: string }[] = [
    { label: 'Playtime', value: hours(e.game.playtimeMinutes), icon: 'i-lucide-clock' },
  ]
  if (e.game.playtimeTwoWeeksMinutes > 0) out.push({ label: 'Last 2 weeks', value: hours(e.game.playtimeTwoWeeksMinutes), icon: 'i-lucide-activity' })
  out.push({ label: 'Last played', value: e.game.lastPlayedAt ? dateFormat.format(e.game.lastPlayedAt) : 'never', icon: 'i-lucide-calendar-clock' })
  if (e.steam?.purchasedAt) out.push({ label: 'In library since', value: dateFormat.format(e.steam.purchasedAt), icon: 'i-lucide-shopping-bag' })
  if (e.store?.releasedAt) out.push({ label: 'Released', value: dateFormat.format(e.store.releasedAt), icon: 'i-lucide-rocket' })
  if (e.acquisition) out.push({ label: 'Obtained', value: ACQUISITION_LABELS[e.acquisition], icon: 'i-lucide-key-round' })
  const price = e.store?.price
  if (price) {
    const value = price.discountPct > 0 ? `${price.formatted} (−${price.discountPct}%, usually ${price.formattedOriginal ?? '?'})` : price.formatted
    out.push({ label: 'Price today', value, icon: 'i-lucide-tag' })
  } else if (e.store?.regionBlocked) {
    out.push({ label: 'Steam store', value: 'Not sold in your country', icon: 'i-lucide-store' })
  } else if (e.delisted) {
    out.push({ label: 'Steam store', value: 'No longer sold on its own', icon: 'i-lucide-store' })
  }
  return out
})

const reviewColor = computed(() => {
  const score = props.entry?.store?.review?.score ?? 0
  return score === 0 ? 'text-muted' : score >= 6 ? 'text-success' : score === 5 ? 'text-warning' : 'text-error'
})
const metacriticColor = (score: number) => (score >= 75 ? 'text-success' : score >= 50 ? 'text-warning' : 'text-error')

// Play status (ADR 0017): the status collections show as the status, not among the collections.
const statusGroup = useStatusGroup()
const statusNames = computed(() => new Set(statusGroup.usable.value.map((s) => s.name)))
const currentStatus = computed(() => {
  const keys = props.row?.statuses ?? []
  if (keys.length === 0) return null
  if (keys.length > 1) return { label: `${keys.length} statuses`, dot: dotClass('warning') }
  const key = keys[0] ?? ''
  return { label: statusGroup.nameOf(key), dot: dotClass(statusGroup.colorOf(key)) }
})

/** Collections with queued additions (+) and removals (struck through). */
const collections = computed(() => {
  const r = props.row
  if (!r) return []
  return [
    ...r.collections.map((name) => ({ name, state: r.pendingRemove.includes(name) ? 'remove' : 'in' })),
    ...r.pendingAdd.filter((name) => !r.collections.includes(name)).map((name) => ({ name, state: 'add' })),
  ].filter((c) => !statusNames.value.has(c.name))
})
// The game's last change applied to Steam, from the activity: "Hidden in Steam on Dec 14 · Rule: …".
const activity = useActivity()
const { originLabel } = useRules()
watch(
  () => [open.value, props.entry?.game.appId] as const,
  ([isOpen]) => {
    if (isOpen) void activity.load()
  },
  { immediate: true },
)
const lastChangeFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const lastChange = computed(() => {
  const appId = props.entry?.game.appId
  const found = appId === undefined ? null : lastSteamChange(activity.entries.value, appId)
  if (!found) return null
  const what = describeDone(found.change)
  const origin = originLabel(found.origin)
  return `${what.charAt(0).toUpperCase()}${what.slice(1)} on ${lastChangeFormat.format(found.at)}${origin ? ` · ${origin}` : ' · by you'}`
})

const hiddenState = computed(() => {
  const r = props.row
  if (!r) return null
  if (r.pendingHidden !== null) return r.pendingHidden ? 'Will be hidden in Steam' : 'Will be unhidden in Steam'
  return r.hidden ? 'Hidden in Steam' : null
})
</script>

<template>
  <USlideover v-model:open="open" :dismissible="!locked" :title="entry?.game.name ?? 'Game'" :ui="{ content: 'sm:max-w-none sm:w-(--bx-details-width)' }">
    <template #content>
      <div class="relative flex h-full min-h-0 flex-col">
        <!-- Drag to resize; a double click goes back to the default width. -->
        <div
          class="absolute inset-y-0 left-0 z-10 hidden w-1.5 cursor-col-resize transition-colors hover:bg-primary/40 sm:block"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize the details"
          @pointerdown="startResize"
          @dblclick="resetWidth"
        />
        <!--
          The gallery beside the panel: inside its layer, so it sits above the dimming and a click on it
          isn't a click outside. right-full puts it just left of the panel. bx-stage (main.css) cancels the
          panel's slide for it, so only the panel slides and the gallery fades.
        -->
        <div
          v-if="entry && mediaBeside"
          class="bx-stage absolute inset-y-0 right-full hidden items-center justify-center overflow-y-auto p-8 sm:flex"
          :style="{ width: `${stageWidth}px` }"
        >
          <GameMedia :key="entry.game.appId" :app-id="entry.game.appId" layout="stage" class="w-full max-w-6xl" />
        </div>
        <!-- Triage puts its progress on top and its keys at the bottom. -->
        <slot name="top" />
        <!-- Keyed by game, so the next one starts at the top of the panel. -->
        <div v-if="entry && row" :key="entry.game.appId" class="flex min-h-0 flex-1 flex-col">
          <!-- Hero: the game's library art with its logo, the name and subtitle below it as text. -->
          <GameHero :entry="entry" :subtitle="subtitle">
            <UButton
              icon="i-lucide-x"
              color="neutral"
              variant="soft"
              class="absolute top-3 right-3 rounded-full"
              aria-label="Close"
              @click="open = false"
            />
          </GameHero>

          <!-- Your triage: marks, Steam changes (queued), open in Steam. -->
          <div class="flex flex-wrap items-center gap-1 border-b border-default px-5 py-2.5">
            <!-- A Steam icon when a rule reacts to the mark; the tooltip says what it does (ADR 0023). -->
            <UTooltip v-for="m in MARKS" :key="m.mark" :text="sentence(consequence(m.mark, entry))" :disabled="!consequence(m.mark, entry)">
              <UButton
                size="sm"
                :color="row.mark === m.mark ? m.color : 'neutral'"
                :variant="row.mark === m.mark ? 'soft' : 'ghost'"
                :icon="m.icon"
                @click="emit('mark', row.mark === m.mark ? null : m.mark)"
              >
                {{ m.label }}
                <UIcon v-if="consequence(m.mark, entry)" name="i-lucide-folder-sync" class="size-3.5 opacity-70" />
              </UButton>
            </UTooltip>
            <USeparator orientation="vertical" class="mx-1 h-5" />
            <UDropdownMenu :items="statusMenu">
              <UButton size="sm" color="neutral" variant="ghost" trailing-icon="i-lucide-chevron-down">
                <span v-if="currentStatus" class="size-2 shrink-0 rounded-full" :class="currentStatus.dot" />
                <UIcon v-else name="i-lucide-list-checks" class="size-4" />
                {{ currentStatus?.label ?? 'Status' }}
              </UButton>
            </UDropdownMenu>
            <div class="ml-auto flex items-center gap-1">
              <UDropdownMenu :items="steamMenu" :content="{ align: 'end' }">
                <UButton size="sm" color="neutral" variant="ghost" icon="i-lucide-folder-sync" trailing-icon="i-lucide-chevron-down">Steam</UButton>
              </UDropdownMenu>
              <UButton size="sm" color="neutral" variant="outline" icon="i-lucide-external-link" @click="emit('openInSteam')">Open in Steam</UButton>
            </div>
          </div>

          <UTabs v-if="tabs.length > 1" v-model="activeTab" :items="tabs" :content="false" variant="link" size="sm" color="neutral" class="px-5 pt-1" />

          <div class="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            <AchievementsDetail v-if="activeTab === 'achievements'" :data="achievements" :error="achievementsError" />

            <div v-else class="flex flex-col gap-6">
              <GameMedia v-if="!mediaBeside" :app-id="entry.game.appId" />

              <!-- Scores -->
              <div v-if="entry.store?.review || entry.steam?.metacriticScore" class="flex flex-wrap gap-8">
                <div v-if="entry.store?.review" class="flex flex-col">
                  <span class="text-xs text-muted">Steam reviews</span>
                  <span class="flex items-baseline gap-2">
                    <span class="text-2xl font-semibold tabular-nums" :class="reviewColor">{{ entry.store.review.percent }}%</span>
                    <span class="text-sm text-muted">{{ entry.store.review.label || 'Too few to score' }} · {{ entry.store.review.count.toLocaleString() }}</span>
                  </span>
                </div>
                <div v-if="entry.steam?.metacriticScore" class="flex flex-col">
                  <span class="text-xs text-muted">Metacritic</span>
                  <span class="text-2xl font-semibold tabular-nums" :class="metacriticColor(entry.steam.metacriticScore)">{{ entry.steam.metacriticScore }}</span>
                </div>
                <button
                  v-if="entry.achievements && !entry.achievements.private"
                  type="button"
                  class="flex flex-col text-left"
                  @click="activeTab = 'achievements'"
                >
                  <span class="text-xs text-muted">Achievements</span>
                  <span class="flex items-baseline gap-2">
                    <span class="text-2xl font-semibold tabular-nums" :class="entry.achievements.perfect ? 'text-success' : 'text-highlighted'">
                      {{ entry.achievements.unlocked ?? '?' }}<span class="text-base text-muted"> / {{ entry.achievements.total }}</span>
                    </span>
                    <UIcon v-if="entry.achievements.perfect" name="i-lucide-medal" class="size-5 self-center text-success" />
                  </span>
                </button>
              </div>

              <!-- Facts -->
              <dl class="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                <div v-for="f in facts" :key="f.label" class="flex items-start gap-2">
                  <UIcon :name="f.icon" class="mt-0.5 size-4 shrink-0 text-muted" />
                  <div>
                    <dt class="text-xs text-muted">{{ f.label }}</dt>
                    <dd class="text-sm tabular-nums text-highlighted">{{ f.value }}</dd>
                  </div>
                </div>
              </dl>

              <!-- Junk likelihood (ADR 0018): a suggestion with its reasons; marked games have none. -->
              <section v-if="entry.junk" class="flex flex-col gap-2">
                <h3 class="flex items-center gap-2 text-xs font-medium text-muted">
                  Junk likelihood
                  <UBadge :color="JUNK_COLORS[entry.junk.band]" variant="subtle" size="sm">{{ JUNK_LABELS[entry.junk.band] }} · {{ entry.junk.score }}</UBadge>
                </h3>
                <ul v-if="entry.junk.reasons.length > 0" class="flex flex-col gap-1 text-sm">
                  <li v-for="r in entry.junk.reasons" :key="r.text" class="flex items-baseline gap-2">
                    <span class="w-8 shrink-0 text-right tabular-nums" :class="r.points > 0 ? 'text-error' : 'text-success'">{{ r.points > 0 ? `+${r.points}` : `−${-r.points}` }}</span>
                    <span class="text-toned">{{ r.text }}</span>
                  </li>
                </ul>
                <p v-else class="text-sm text-muted">Nothing points either way.</p>
              </section>

              <p v-if="entry.store?.description" class="text-sm leading-relaxed text-toned">{{ entry.store.description }}</p>

              <section v-if="entry.store?.tags.length" class="flex flex-col gap-2">
                <h3 class="text-xs font-medium text-muted">Tags</h3>
                <div class="flex flex-wrap gap-1.5">
                  <UBadge v-for="t in entry.store.tags" :key="t" color="neutral" variant="soft">{{ t }}</UBadge>
                </div>
              </section>

              <section v-if="entry.store?.playerModes.length || entry.store?.features.length" class="flex flex-col gap-2">
                <h3 class="text-xs font-medium text-muted">Modes and features</h3>
                <div class="flex flex-wrap gap-1.5">
                  <UBadge v-for="m in entry.store?.playerModes" :key="m" color="neutral" variant="outline">{{ m }}</UBadge>
                  <UBadge v-for="f in entry.store?.features" :key="f" color="neutral" variant="outline" class="text-muted">{{ f }}</UBadge>
                </div>
              </section>

              <section class="flex flex-col gap-2">
                <h3 class="text-xs font-medium text-muted">In Steam</h3>
                <div class="flex flex-wrap items-center gap-1.5">
                  <UBadge
                    v-for="c in collections"
                    :key="c.name"
                    :color="c.state === 'add' ? 'primary' : 'neutral'"
                    variant="outline"
                    :icon="c.state === 'add' ? 'i-lucide-plus' : undefined"
                    :class="c.state === 'remove' ? 'line-through' : ''"
                  >
                    {{ c.name }}
                  </UBadge>
                  <span v-if="collections.length === 0" class="text-sm text-muted">In no collection</span>
                  <UBadge v-if="hiddenState" color="neutral" variant="subtle" icon="i-lucide-eye-off">{{ hiddenState }}</UBadge>
                  <UBadge v-if="row.shared" color="neutral" variant="subtle" icon="i-lucide-users">Family shared</UBadge>
                </div>
                <p v-if="lastChange" class="flex items-center gap-1.5 text-xs text-muted">
                  <UIcon name="i-lucide-history" class="size-3.5 shrink-0" />
                  <span>{{ lastChange }}</span>
                  <ULink to="/activity" class="text-primary">Activity</ULink>
                </p>
                <p v-if="entry.store?.publishers.length" class="text-xs text-muted">Published by {{ entry.store.publishers.join(', ') }}</p>
              </section>
            </div>
          </div>
        </div>
        <slot v-else name="empty" />
        <slot name="bottom" />
      </div>
    </template>
  </USlideover>
</template>
