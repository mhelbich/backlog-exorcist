<script setup lang="ts">
import { MAX_STATUSES, RECOMMENDED_STATUSES } from '@backlog-exorcist/core'
import { colorAt, dotClass } from '~/composables/useStatusGroup'

/**
 * The status group on the Collections page (ADR 0017): a recommendation to opt into while there is
 * none, the statuses with their collections once there is one.
 */
const { statuses, colorOf, setup, remove } = useStatusGroup()
const { view } = useLibrary()

// Names for the setup, editable before anything is created.
const names = ref<string[]>([...RECOMMENDED_STATUSES])
const busy = ref(false)
const confirmRemove = ref(false)

const cleaned = computed(() => names.value.map((n) => n.trim()).filter((n) => n !== ''))
const duplicate = computed(() => cleaned.value.find((n, i) => cleaned.value.findIndex((m) => m.toLowerCase() === n.toLowerCase()) !== i) ?? null)
/** Which names already exist as collections, so the user knows nothing new is made for them. */
const existing = computed(() => new Set((view.value?.collections ?? []).filter((c) => c.writable).map((c) => c.name)))
const sizeOf = (id: string | null) => (id === null ? null : (view.value?.collections.find((c) => c.id === id)?.size ?? null))

async function create() {
  busy.value = true
  try {
    await setup(cleaned.value)
  } finally {
    busy.value = false
  }
}

async function removeGroup() {
  confirmRemove.value = false
  await remove()
  names.value = [...RECOMMENDED_STATUSES]
}
</script>

<template>
  <UCard>
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <h2 class="font-semibold">Play status</h2>
        <UButton v-if="statuses" color="neutral" variant="ghost" size="sm" icon="i-lucide-trash-2" @click="confirmRemove = true">Remove status group</UButton>
      </div>
    </template>

    <!-- Not set up: the recommendation, opt-in. -->
    <div v-if="!statuses" class="flex flex-col gap-4 text-sm">
      <p>
        Track where each game is in your playing, separate from whether it's worth keeping. Each status is a collection in
        Steam, so it also shows in the Steam client and on the Steam Deck. A game has one status at a time: setting a new
        one takes it out of the old one.
      </p>
      <p class="text-muted">
        Here's a set to start with. Rename, remove or add statuses before you create them; existing collections with the
        same name are used. New collections are created in Steam when you apply the pending changes.
      </p>
      <ul class="flex flex-col gap-2">
        <li v-for="(_, i) in names" :key="i" class="flex items-center gap-2">
          <span class="size-2.5 shrink-0 rounded-full" :class="dotClass(colorAt(i))" />
          <UInput v-model="names[i]" :maxlength="100" class="flex-1" :aria-label="`Status ${i + 1}`" />
          <UBadge v-if="existing.has(names[i]?.trim() ?? '')" color="neutral" variant="subtle" size="sm">exists</UBadge>
          <UButton icon="i-lucide-x" color="neutral" variant="ghost" size="sm" :aria-label="`Remove ${names[i]}`" @click="names.splice(i, 1)" />
        </li>
      </ul>
      <div class="flex flex-wrap items-center gap-2">
        <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-plus" :disabled="names.length >= MAX_STATUSES" @click="names.push('')">Add status</UButton>
        <UButton class="ml-auto" icon="i-lucide-list-checks" :loading="busy" :disabled="cleaned.length === 0 || duplicate !== null" @click="create">
          Set up {{ cleaned.length }} status{{ cleaned.length === 1 ? '' : 'es' }}
        </UButton>
      </div>
      <p v-if="duplicate" class="text-error">"{{ duplicate }}" is in the list twice.</p>
    </div>

    <!-- Set up: the statuses and their collections. -->
    <ul v-else class="flex flex-col gap-2 text-sm">
      <li v-for="s in statuses" :key="s.key" class="flex items-center gap-2">
        <span class="size-2.5 shrink-0 rounded-full" :class="dotClass(colorOf(s.key))" />
        <span class="font-medium">{{ s.name }}</span>
        <span v-if="s.state === 'linked' && sizeOf(s.collectionId) !== null" class="text-muted">{{ sizeOf(s.collectionId) }} {{ sizeOf(s.collectionId) === 1 ? 'game' : 'games' }}</span>
        <UBadge v-if="s.state === 'queued'" color="primary" variant="subtle" size="sm" icon="i-lucide-clock">Created on apply</UBadge>
        <UBadge v-if="s.state === 'missing'" color="warning" variant="subtle" size="sm" icon="i-lucide-triangle-alert">Collection gone</UBadge>
      </li>
      <li class="pt-2 text-muted">
        Set statuses from the library: the selection bar, a game's menu or its details. Renaming a status collection here or
        in Steam keeps it in the group.
      </li>
    </ul>

    <UModal v-model:open="confirmRemove" title="Remove the status group?" description="The collections stay in Steam with their games; the app just stops treating them as statuses.">
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="confirmRemove = false">Cancel</UButton>
          <UButton color="error" @click="removeGroup">Remove</UButton>
        </div>
      </template>
    </UModal>
  </UCard>
</template>
