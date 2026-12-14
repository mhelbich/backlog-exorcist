<script setup lang="ts">
const { count, openOutbox } = usePendingChanges()
// The daily automatic backup of marks, statuses and rules (ADR 0027), once per start.
const { autoBackup } = useBackup()
onMounted(() => void autoBackup())
const links = computed(() => [
  { label: 'Library', icon: 'i-lucide-library', to: '/' },
  { label: 'Organize', icon: 'i-lucide-folders', to: '/organize' },
  {
    // Not a page: opens the outbox over whatever page is open (ADR 0024).
    label: 'Steam',
    icon: 'i-lucide-folder-sync',
    onSelect: openOutbox,
    // The number of pending changes, so they aren't forgotten.
    ...(count.value > 0 ? { badge: { label: String(count.value), color: 'primary' as const, variant: 'subtle' as const } } : {}),
  },
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
])
/** The second group at the bottom of the sidebar: information, not work. */
const infoLinks = [
  { label: 'Guide', icon: 'i-lucide-circle-help', to: '/guide' },
  { label: 'About', icon: 'i-lucide-info', to: '/about' },
]
</script>

<template>
  <UApp>
    <!-- App shell (Nuxt UI dashboard): a sidebar with navigation and status, and one panel per page that fills the
         window. The sidebar's width and collapsed state are kept in localStorage (cookies are unreliable in the webview). -->
    <UDashboardGroup storage="local" storage-key="bx.shell.v1" unit="rem">
      <UDashboardSidebar
        id="sidebar"
        collapsible
        resizable
        :default-size="14"
        :min-size="12"
        :max-size="20"
        :collapsed-size="4"
        :ui="{ footer: 'flex-col items-stretch gap-3 border-t border-default py-3' }"
      >
        <template #header="{ collapsed }">
          <!-- Centered when collapsed, so the logo lines up with the navigation icons below it. -->
          <div class="flex w-full min-w-0 items-center gap-1.5" :class="collapsed ? 'justify-center' : ''">
            <UIcon name="i-lucide-ghost" class="size-5 shrink-0 text-primary" />
            <span v-if="!collapsed" class="truncate font-semibold tracking-tight">Backlog Exorcist</span>
          </div>
        </template>

        <template #default="{ collapsed }">
          <!-- Opens the search (Ctrl+K), AppSearch below. -->
          <UDashboardSearchButton :collapsed="collapsed" />
          <UNavigationMenu :items="links" orientation="vertical" :collapsed="collapsed" tooltip />
          <UNavigationMenu :items="infoLinks" orientation="vertical" :collapsed="collapsed" tooltip class="mt-auto" />
        </template>

        <template #footer="{ collapsed }">
          <AppUpdate :collapsed="collapsed" />
          <SidebarStatus :collapsed="collapsed" />
          <div class="flex items-center gap-1" :class="collapsed ? 'flex-col' : ''">
            <ThemePicker />
            <UDashboardSidebarCollapse :class="collapsed ? '' : 'ml-auto'" />
          </div>
        </template>
      </UDashboardSidebar>

      <NuxtPage />
      <SteamOutbox />
      <AppSearch />
    </UDashboardGroup>
  </UApp>
</template>
