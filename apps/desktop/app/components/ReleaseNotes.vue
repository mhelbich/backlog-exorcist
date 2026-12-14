<script setup lang="ts">
import { appVersion } from '~/lib/services'

/**
 * "What's new" on the About page: CHANGELOG.md, parsed at build time (nuxt.config.ts). The installed
 * version is open, earlier ones are folded (NoteGroups renders them, without injecting HTML).
 */
interface Entry {
  version: string
  date: string | null
  groups: { title: string; items: string[] }[]
}
declare const __BX_CHANGELOG__: Entry[]
const entries: Entry[] = __BX_CHANGELOG__


const current = computed(() => entries.find((e) => e.version === appVersion) ?? entries[0] ?? null)
const older = computed(() => entries.filter((e) => e !== current.value && e.date !== null))
const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
const when = (e: Entry) => (e.date === null ? 'not released yet' : dateFormat.format(new Date(`${e.date}T12:00:00`)))
</script>

<template>
  <UCard v-if="current">
    <template #header>
      <div class="flex items-baseline justify-between gap-4">
        <h2 class="font-semibold">What's new in {{ current.version }}</h2>
        <span class="text-xs text-muted">{{ when(current) }}</span>
      </div>
    </template>

    <div class="flex flex-col gap-4 text-sm">
      <NoteGroups :groups="current.groups" />

      <UCollapsible v-for="e in older" :key="e.version">
        <UButton color="neutral" variant="ghost" size="sm" trailing-icon="i-lucide-chevron-down" class="-mx-2.5">
          {{ e.version }} <span class="font-normal text-muted">· {{ when(e) }}</span>
        </UButton>
        <template #content>
          <NoteGroups :groups="e.groups" class="pt-2" />
        </template>
      </UCollapsible>
    </div>
  </UCard>
</template>
