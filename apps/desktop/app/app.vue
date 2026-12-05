<script setup lang="ts">
const links = [
  { label: 'Library', icon: 'i-lucide-library', to: '/' },
  { label: 'Sync to Steam', icon: 'i-lucide-folder-sync', to: '/steam' },
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
]
</script>

<template>
  <UApp>
    <div class="flex h-screen flex-col">
      <header class="flex items-center gap-6 border-b border-default px-4 py-2">
        <span class="font-semibold tracking-tight">Backlog Exorcist</span>
        <UNavigationMenu :items="links" />
        <div class="ml-auto"><ThemePicker /></div>
      </header>
      <main class="flex min-h-0 flex-1 flex-col overflow-auto p-4">
        <NuxtPage />
      </main>
    </div>
  </UApp>
</template>
