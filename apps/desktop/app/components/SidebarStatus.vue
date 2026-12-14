<script setup lang="ts">
import { inDesktopApp } from '~/lib/services'

/** Library and Steam freshness plus background work, at the bottom of the sidebar. Icons only when collapsed. */
const props = defineProps<{ collapsed: boolean }>()

// The Steam line opens the outbox and says when Steam runs in debug mode (ADR 0024).
const { steamStatus, openOutbox } = usePendingChanges()
const { view, refreshing, readingSteam, enriching, enrichError, checkingOwnership, ownershipError, syncingAchievements, achievementsError } = useLibrary()

// "2 minutes ago" goes stale while the app is open, so the clock ticks once a minute.
const now = ref(Date.now())
let timer: ReturnType<typeof setInterval> | undefined
onMounted(() => (timer = setInterval(() => (now.value = Date.now()), 60_000)))
onBeforeUnmount(() => clearInterval(timer))

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
function ago(at: Date | null | undefined): string | null {
  if (!at) return null
  const minutes = Math.round((at.getTime() - now.value) / 60000)
  if (Math.abs(minutes) < 60) return relative.format(minutes, 'minute')
  if (Math.abs(minutes) < 60 * 48) return relative.format(Math.round(minutes / 60), 'hour')
  return relative.format(Math.round(minutes / 1440), 'day')
}

interface Line {
  key: string
  icon: string
  text: string
  spin?: boolean
  tone?: 'muted' | 'warning'
  tooltip?: string
  /** A click on the line does this. */
  action?: () => void
}

const lines = computed<Line[]>(() => {
  if (!inDesktopApp || !view.value) return []
  const out: Line[] = [
    refreshing.value
      ? { key: 'library', icon: 'i-lucide-loader-circle', text: 'Fetching library', spin: true }
      : { key: 'library', icon: 'i-lucide-library', text: `Library ${ago(view.value.fetchedAt)}`, tooltip: 'When the owned games were last fetched' },
    readingSteam.value
      ? { key: 'steam', icon: 'i-lucide-loader-circle', text: 'Reading Steam', spin: true }
      : steamStatus.value?.kind === 'ready'
        ? { key: 'steam', icon: 'i-lucide-shield-alert', text: 'Steam in debug mode', tone: 'warning', tooltip: 'Other programs can control Steam while it\'s on. Open the outbox to restart it normally.', action: openOutbox }
        : view.value.steamReadAt
          ? { key: 'steam', icon: 'i-lucide-folder-sync', text: `Steam ${ago(view.value.steamReadAt)}`, tooltip: 'When hidden status and collections were last read from the Steam client. Opens the outbox.', action: openOutbox }
          : { key: 'steam', icon: 'i-lucide-folder-sync', text: 'Steam not read yet', tone: 'muted', action: openOutbox },
  ]
  if (enriching.value) out.push({ key: 'store', icon: 'i-lucide-loader-circle', spin: true, text: `Store data ${enriching.value.done}/${enriching.value.total}` })
  else if (checkingOwnership.value) {
    const { done, total } = checkingOwnership.value
    out.push({ key: 'own', icon: 'i-lucide-loader-circle', spin: true, text: total > 0 ? `Licenses ${done}/${total}` : 'Checking licenses' })
  } else if (syncingAchievements.value) {
    const { done, total } = syncingAchievements.value
    out.push({ key: 'ach', icon: 'i-lucide-loader-circle', spin: true, text: total > 0 ? `Achievements ${done}/${total}` : 'Checking achievements' })
  }
  if (enrichError.value) out.push({ key: 'store-error', icon: 'i-lucide-triangle-alert', tone: 'warning', text: 'Store data incomplete', tooltip: `${enrichError.value} It's tried again on the next sync.` })
  if (ownershipError.value) {
    out.push({ key: 'own-error', icon: 'i-lucide-triangle-alert', tone: 'warning', text: 'Licenses incomplete', tooltip: `${ownershipError.value} It's tried again on the next sync.` })
  }
  if (achievementsError.value) {
    out.push({ key: 'ach-error', icon: 'i-lucide-triangle-alert', tone: 'warning', text: 'Achievements incomplete', tooltip: `${achievementsError.value} It's tried again on the next sync.` })
  }
  return out
})
</script>

<template>
  <ul v-if="lines.length > 0" class="flex flex-col gap-1.5 text-xs text-muted" :class="props.collapsed ? 'items-center' : ''">
    <li v-for="line in lines" :key="line.key">
      <UTooltip :text="props.collapsed ? (line.tooltip ? `${line.text}: ${line.tooltip}` : line.text) : (line.tooltip ?? '')" :disabled="!props.collapsed && !line.tooltip">
        <component
          :is="line.action ? 'button' : 'span'"
          :type="line.action ? 'button' : undefined"
          class="flex items-center gap-2"
          :class="[line.tone === 'warning' ? 'text-warning' : '', line.action ? 'cursor-pointer hover:text-default' : '']"
          @click="line.action?.()"
        >
          <UIcon :name="line.icon" class="size-4 shrink-0" :class="line.spin ? 'animate-spin' : ''" />
          <span v-if="!props.collapsed" class="truncate">{{ line.text }}</span>
        </component>
      </UTooltip>
    </li>
  </ul>
</template>
