<script setup lang="ts">
import type { GameAchievements } from '@backlog-exorcist/core'
import { setSegments, sharePercent } from '~/lib/achievement-sets'

/**
 * One game's achievements: an overview (counted progress, one bar segment per counted set, a legend),
 * then the achievements per set, what's left first.
 */
const props = defineProps<{
  /** Null while loading. */
  data: GameAchievements | null
  error: string | null
}>()

const detailSummary = computed(() => props.data?.summary ?? null)
const detailSegments = computed(() => (detailSummary.value ? setSegments(detailSummary.value) : []))
/** The set's color in the bar; null for sets that aren't counted. A game without sets has one segment. */
const setColor = (id: number) => detailSegments.value.find((s) => s.id === id || s.id === -1)?.color ?? null
const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
</script>

<template>
  <div class="flex flex-col gap-4">
    <UAlert v-if="error" color="error" variant="subtle" :description="error" />
    <p v-else-if="data === null" class="text-sm text-muted">Loading…</p>
    <p v-else-if="data.summary?.private" class="text-sm text-muted">
      This game is marked as private in Steam, and Steam doesn't share the achievements of private games, not even with
      your own API key.
    </p>
    <p v-else-if="data.groups === null && data.unplayed" class="text-sm text-muted">
      You haven't played this yet, and Steam didn't return its list of achievements. Games that left the store sometimes
      lose it.
    </p>
    <p v-else-if="data.groups === null" class="text-sm text-muted">
      The list isn't loaded yet. It follows in the background, after the app has seen that you played the game.
    </p>
    <div v-else class="flex flex-col gap-6">
      <UAlert
        v-if="data.unplayed"
        color="neutral"
        variant="subtle"
        icon="i-lucide-circle-dashed"
        description="You haven't played this yet, so everything is still locked. The list comes from Steam and isn't stored."
      />
      <!-- Overview: counted progress, one bar segment per counted set, and a legend in the same colors. -->
      <div v-if="detailSummary" class="flex flex-col gap-3">
        <div class="flex items-center gap-3">
          <span class="text-2xl font-semibold tabular-nums">{{ detailSummary.unlocked ?? '?' }} / {{ detailSummary.total }}</span>
          <UBadge v-if="detailSummary.perfect" color="success" variant="subtle" icon="i-lucide-medal">100%</UBadge>
          <span v-else class="text-muted tabular-nums">{{ detailSummary.percent }}%</span>
        </div>
        <div class="flex h-2.5 w-full gap-0.5">
          <span
            v-for="s in detailSegments"
            :key="s.id"
            class="h-full overflow-hidden rounded-full bg-elevated"
            :style="{ flex: `${Math.max(s.total, 1)} 1 0` }"
          >
            <span class="block h-full" :class="s.color" :style="{ width: `${s.total === 0 ? 0 : Math.floor((s.unlocked / s.total) * 100)}%` }" />
          </span>
        </div>
        <ul v-if="detailSummary.sets.length > 0" class="flex flex-col gap-1 text-sm">
          <li v-for="s in detailSummary.sets" :key="s.id" class="flex items-center gap-2">
            <span class="size-2.5 shrink-0 rounded-full" :class="setColor(s.id) ?? 'bg-accented'" />
            <span :class="s.achievable && !s.archived ? '' : 'text-muted'">{{ s.name }}</span>
            <UBadge v-if="s.dlc" color="neutral" variant="outline" size="sm">DLC</UBadge>
            <span v-if="!s.achievable" class="text-xs text-muted">not owned, not counted</span>
            <span v-else-if="s.archived" class="text-xs text-muted">archived, not counted</span>
            <span class="ml-auto tabular-nums text-muted">{{ s.unlocked }} / {{ s.total }}</span>
          </li>
        </ul>
        <div class="flex flex-wrap gap-2">
          <UBadge v-if="detailSummary.rarestLeftPercent !== null" color="neutral" variant="subtle" icon="i-lucide-gem">
            Rarest left: {{ sharePercent(detailSummary.rarestLeftPercent) }} of players
          </UBadge>
          <UBadge v-if="detailSummary.multiplayerLeft > 0" color="warning" variant="subtle" icon="i-lucide-users">
            {{ detailSummary.multiplayerLeft }} may need other players
          </UBadge>
          <UBadge v-if="detailSummary.notCounted > 0" color="neutral" variant="subtle" icon="i-lucide-circle-slash">
            {{ detailSummary.notCounted }} not counted
          </UBadge>
        </div>
      </div>

      <!-- One section per set: what's left first (most common first), then unlocked (newest first), archived last. -->
      <section v-for="g in data.groups" :key="g.id" class="flex flex-col gap-2" :class="g.counted ? '' : 'opacity-70'">
        <div class="flex items-center gap-2 border-b border-default pb-1">
          <span class="size-2.5 shrink-0 rounded-full" :class="setColor(g.id) ?? 'bg-accented'" />
          <h3 class="text-sm font-semibold">{{ g.name }}</h3>
          <span class="ml-auto text-sm tabular-nums text-muted">{{ g.unlocked }} / {{ g.total }}</span>
        </div>
        <div v-for="a in g.achievements" :key="a.id" class="flex items-start gap-3 text-sm" :class="a.archived ? 'opacity-60' : ''">
          <UIcon
            :name="a.archived ? 'i-lucide-archive' : a.unlockedAt ? 'i-lucide-check' : 'i-lucide-lock'"
            class="mt-0.5 size-4 shrink-0"
            :class="a.unlockedAt && !a.archived ? 'text-success' : 'text-muted'"
          />
          <div class="min-w-0 flex-1">
            <div class="font-medium">{{ a.name }}</div>
            <div class="text-muted">{{ a.description || (a.hidden ? 'Hidden until unlocked' : '') }}</div>
            <div v-if="a.progress && !a.unlockedAt && !a.archived" class="mt-1 flex items-center gap-2 text-xs tabular-nums text-muted">
              <span class="h-1 w-24 overflow-hidden rounded-full bg-elevated">
                <span class="block h-full rounded-full bg-primary" :style="{ width: `${Math.floor((a.progress.current / a.progress.max) * 100)}%` }" />
              </span>
              {{ a.progress.current.toLocaleString() }} / {{ a.progress.max.toLocaleString() }}
            </div>
          </div>
          <UTooltip v-if="a.maybeMultiplayer && !a.unlockedAt && !a.archived" text="Its name or description mentions other players">
            <UIcon name="i-lucide-users" class="mt-0.5 size-4 shrink-0 text-warning" />
          </UTooltip>
          <span v-if="a.archived" class="shrink-0 text-muted">archived</span>
          <span v-else-if="a.unlockedAt" class="shrink-0 text-muted">{{ dateFormat.format(a.unlockedAt) }}</span>
          <span v-else class="w-14 shrink-0 text-right tabular-nums" :class="(a.globalPercent ?? 100) < 5 ? 'text-error' : 'text-muted'">
            {{ sharePercent(a.globalPercent) }}
          </span>
        </div>
      </section>
    </div>
  </div>
</template>
