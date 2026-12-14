<script setup lang="ts">
// The Steam page became the outbox (ADR 0024): old links open the library with it open.
const { openOutbox } = usePendingChanges()
openOutbox()
void navigateTo('/', { replace: true })
</script>

<template>
  <div />
</template>
