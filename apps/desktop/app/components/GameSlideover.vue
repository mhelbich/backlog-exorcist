<script setup lang="ts">
import type { GameAchievements, GameLogo, LibraryEntry, LogoPin, Mark } from '@backlog-exorcist/core'
import type { DropdownMenuItem } from '@nuxt/ui'
import { kindLabels } from '~/lib/labels'
import type { Row } from '~/lib/library-row'
import { errorMessage, library } from '~/lib/services'
import { dotClass } from '~/composables/useStatusGroup'
import { ACQUISITION_LABELS, JUNK_COLORS, JUNK_LABELS } from '~/composables/useLibraryViews'

/**
 * Everything about one game: hero art, facts and scores, your triage (mark, collections, hidden),
 * and its achievements by set. Opened from the library's cover, name, row menu or Achievements cell.
 */
const props = defineProps<{
  entry: LibraryEntry | null
  /** The same game as a table row: mark and queued Steam changes. */
  row: Row | null
  /** Hide/unhide and collections, as the library's Steam menu builds them for this game. */
  steamMenu: DropdownMenuItem[][]
  /** Set the play status, as the library builds it for this game. */
  statusMenu: DropdownMenuItem[][]
}>()
const emit = defineEmits<{ mark: [mark: Mark | null]; openInSteam: [] }>()
const open = defineModel<boolean>('open', { required: true })
const tab = defineModel<'overview' | 'achievements'>('tab', { default: 'overview' })

const MARKS: { mark: Mark; label: string; icon: string; color: 'success' | 'error' }[] = [
  { mark: 'keep', label: 'Keep', icon: 'i-lucide-heart', color: 'success' },
  { mark: 'junk', label: 'Junk', icon: 'i-lucide-ghost', color: 'error' },
]

// The library logo over the hero, placed like Steam places it. Stored ones show right away; a
// missing one is looked up in the Steam client when it runs in debug mode, else the name shows.
const logo = ref<GameLogo | null>(null)
const logoShown = ref(false)
async function loadLogo(appId: number) {
  logo.value = null
  logoShown.value = false
  const found = await library.getLogo(appId)
  if (props.entry?.game.appId === appId) logo.value = found
}
/** Box and image alignment per pin; literal classes, so Tailwind sees them. */
const PINS: Record<LogoPin, string> = {
  BottomLeft: 'bottom-0 left-0 object-left-bottom',
  UpperLeft: 'top-0 left-0 object-left-top',
  CenterCenter: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 object-center',
  UpperCenter: 'top-0 left-1/2 -translate-x-1/2 object-top',
  BottomCenter: 'bottom-0 left-1/2 -translate-x-1/2 object-bottom',
}

// Achievements and the logo load when the game opens; switching games while open loads the new one.
const achievements = ref<GameAchievements | null>(null)
const achievementsError = ref<string | null>(null)
watch(
  () => [open.value, props.entry?.game.appId] as const,
  async ([isOpen, appId]) => {
    if (!isOpen || appId === undefined) return
    achievements.value = null
    achievementsError.value = null
    void loadLogo(appId)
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

// The hero art may 404 (legacy URL); then the store header stands in, and without that a plain surface.
const heroFailed = ref(false)
const headerFailed = ref(false)
watch(
  () => props.entry?.game.appId,
  () => {
    heroFailed.value = false
    headerFailed.value = false
  },
)
const heroSrc = computed(() => {
  const images = props.entry?.images
  if (!images) return null
  if (!heroFailed.value && images.hero) return images.hero
  return headerFailed.value ? null : images.header
})
function onHeroError() {
  if (!heroFailed.value && props.entry?.images.hero) heroFailed.value = true
  else headerFailed.value = true
}

const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const hours = (minutes: number) => (minutes === 0 ? '—' : `${(minutes / 60).toLocaleString(undefined, { maximumFractionDigits: 1 })} h`)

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
const hiddenState = computed(() => {
  const r = props.row
  if (!r) return null
  if (r.pendingHidden !== null) return r.pendingHidden ? 'Will be hidden in Steam' : 'Will be unhidden in Steam'
  return r.hidden ? 'Hidden in Steam' : null
})
</script>

<template>
  <USlideover v-model:open="open" :title="entry?.game.name ?? 'Game'" :ui="{ content: 'max-w-2xl' }">
    <template #content>
      <div v-if="entry && row" class="flex h-full min-h-0 flex-col">
        <!-- Hero: the game's library art with its logo, or the name when there's no logo. -->
        <div class="relative h-52 shrink-0 overflow-hidden bg-elevated">
          <img v-if="heroSrc" :src="heroSrc" alt="" class="size-full object-cover" @error="onHeroError">
          <div
            class="absolute inset-0"
            :style="{
              background: logoShown
                ? 'linear-gradient(to top, var(--ui-bg), transparent 18%)'
                : 'linear-gradient(to top, var(--ui-bg) 8%, color-mix(in oklab, var(--ui-bg) 55%, transparent) 50%, transparent)',
            }"
          />
          <div v-if="logo" class="pointer-events-none absolute inset-x-[4%] inset-y-[7%]">
            <img
              v-show="logoShown"
              :key="logo.url"
              :src="logo.url"
              alt=""
              class="absolute object-contain"
              :class="PINS[logo.position.pin]"
              :style="{ width: `${logo.position.widthPct}%`, height: `${logo.position.heightPct}%` }"
              @load="logoShown = true"
              @error="logo = null"
            >
          </div>
          <UButton
            icon="i-lucide-x"
            color="neutral"
            variant="soft"
            class="absolute top-3 right-3 rounded-full"
            aria-label="Close"
            @click="open = false"
          />
          <div v-if="!logoShown" class="absolute inset-x-6 bottom-4 flex flex-col gap-1">
            <h2 class="text-2xl font-semibold text-highlighted text-balance">{{ entry.game.name }}</h2>
            <p v-if="subtitle" class="text-sm text-toned">{{ subtitle }}</p>
          </div>
        </div>
        <div v-if="logoShown" class="px-6 pb-2">
          <h2 class="sr-only">{{ entry.game.name }}</h2>
          <p v-if="subtitle" class="text-sm text-toned">{{ subtitle }}</p>
        </div>

        <!-- Your triage: marks, Steam changes (queued), open in Steam. -->
        <div class="flex flex-wrap items-center gap-1 border-b border-default px-5 py-2.5">
          <UButton
            v-for="m in MARKS"
            :key="m.mark"
            size="sm"
            :color="row.mark === m.mark ? m.color : 'neutral'"
            :variant="row.mark === m.mark ? 'soft' : 'ghost'"
            :icon="m.icon"
            @click="emit('mark', row.mark === m.mark ? null : m.mark)"
          >
            {{ m.label }}
          </UButton>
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
              <p v-if="entry.store?.publishers.length" class="text-xs text-muted">Published by {{ entry.store.publishers.join(', ') }}</p>
            </section>
          </div>
        </div>
      </div>
    </template>
  </USlideover>
</template>
