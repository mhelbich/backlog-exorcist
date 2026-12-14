<script setup lang="ts">
import type { CommandPaletteGroup, CommandPaletteItem } from '@nuxt/ui'
import { markLabels } from '~/lib/labels'

/**
 * Search over games and the app's pages, from everywhere: Ctrl+K (⌘K on macOS) or the button at
 * the top of the sidebar. Picking a game opens its details in the library.
 */
const { view, sync } = useLibrary()
const { openOutbox, count } = usePendingChanges()
const { openGame } = useGameRequest()

const pages: CommandPaletteItem[] = [
  { label: 'Library', icon: 'i-lucide-library', to: '/' },
  { label: 'Organize', description: 'Play status, collections, rules', icon: 'i-lucide-folders', to: '/organize' },
  { label: 'Settings', description: 'API key, profile', icon: 'i-lucide-settings', to: '/settings' },
  { label: 'Guide', description: 'How the app works', icon: 'i-lucide-circle-help', to: '/guide' },
  { label: 'About', description: 'Version, updates, privacy, your data', icon: 'i-lucide-info', to: '/about' },
  { label: 'Activity', description: 'What the app did and when; bug report', icon: 'i-lucide-history', to: '/activity' },
]

const groups = computed<CommandPaletteGroup<CommandPaletteItem>[]>(() => {
  const entries = (view.value?.entries ?? []).filter((e) => e.steam?.inLibrary !== false)
  const games = entries
    .map((e): CommandPaletteItem => {
      const facts = [
        e.mark ? markLabels[e.mark] : null,
        ...(e.steam?.collections ?? []).slice(0, 2),
        e.steam?.hidden ? 'Hidden' : null,
      ].filter((f): f is string => f !== null)
      return {
        label: e.game.name,
        ...(facts.length > 0 ? { suffix: facts.join(' · ') } : {}),
        avatar: { src: e.images.capsule ?? e.images.header, alt: '', loading: 'lazy' },
        onSelect: () => void openGame(e.game.appId),
      }
    })
    .sort((a, b) => (a.label ?? '').localeCompare(b.label ?? ''))
  // Pages and actions first: with an empty search they're what's shown; typing finds games.
  return [
    { id: 'pages', label: 'Go to', items: pages },
    {
      id: 'actions',
      label: 'Actions',
      items: [
        { label: count.value > 0 ? `Review ${count.value} change${count.value === 1 ? '' : 's'} for Steam` : 'Open Steam', icon: 'i-lucide-folder-sync', onSelect: openOutbox },
        { label: 'Sync with Steam', icon: 'i-lucide-refresh-cw', onSelect: () => void sync() },
      ],
    },
    { id: 'games', label: 'Games', items: games },
  ]
})
</script>

<template>
  <UDashboardSearch :groups="groups" :color-mode="false" placeholder="Search games and pages…" />
</template>
