<script setup lang="ts">
const links = [
  { label: 'Library', icon: 'i-lucide-library', to: '/' },
  { label: 'Settings', icon: 'i-lucide-settings', to: '/settings' },
]
</script>

<template>
  <UApp>
    <div class="flex h-screen flex-col">
      <header class="flex items-center gap-6 border-b border-default px-4 py-2">
        <span class="font-semibold tracking-tight">backlog-exorcist</span>
        <UNavigationMenu :items="links" />
      </header>
      <main class="min-h-0 flex-1 overflow-auto p-4">
        <NuxtPage />
      </main>
    </div>
  </UApp>
</template>
