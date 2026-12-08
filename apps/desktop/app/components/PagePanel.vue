<script setup lang="ts">
/** A page in the app shell: a navbar with the title and actions, and a scrolling body with a readable width. */
defineProps<{ id: string; title: string; icon?: string }>()
</script>

<template>
  <UDashboardPanel :id="id">
    <template #header>
      <UDashboardNavbar :title="title" :icon="icon">
        <template #right><slot name="actions" /></template>
      </UDashboardNavbar>
    </template>
    <template #body>
      <slot />
    </template>
  </UDashboardPanel>
</template>
