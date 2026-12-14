<script setup lang="ts">
import { parseNotes } from '~/lib/notes'

/** An available update in the sidebar footer; installs after a confirmation (ADR 0022). */
const props = defineProps<{ collapsed: boolean }>()

const { state, checkForUpdate, install } = useAppUpdate()
const confirm = ref(false)

onMounted(() => void checkForUpdate())

const label = computed(() => {
  const s = state.value
  if (s.kind === 'installing') return s.percent === null ? 'Downloading update' : `Downloading ${s.percent}%`
  if (s.kind === 'available') return `Update to ${s.version}`
  return ''
})

function start() {
  confirm.value = false
  void install()
}
</script>

<template>
  <template v-if="state.kind !== 'none'">
    <UTooltip :text="state.kind === 'available' && state.error ? `The update failed: ${state.error}` : label" :disabled="!props.collapsed && !(state.kind === 'available' && state.error)">
      <UButton
        :icon="state.kind === 'available' && state.error ? 'i-lucide-triangle-alert' : 'i-lucide-download'"
        :color="state.kind === 'available' && state.error ? 'warning' : 'primary'"
        variant="soft"
        size="sm"
        :block="!props.collapsed"
        :square="props.collapsed"
        :loading="state.kind === 'installing'"
        :aria-label="label"
        @click="confirm = true"
      >
        <template v-if="!props.collapsed">{{ label }}</template>
      </UButton>
    </UTooltip>

    <UModal
      v-if="state.kind === 'available'"
      v-model:open="confirm"
      :title="`Install Backlog Exorcist ${state.version}?`"
      description="The app downloads the update, closes, installs it and starts again. Your library, marks and settings stay."
    >
      <template v-if="state.notes" #body>
        <NoteGroups :groups="parseNotes(state.notes)" class="max-h-64 overflow-y-auto" />
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" @click="confirm = false">Later</UButton>
          <UButton icon="i-lucide-download" @click="start">Install and restart</UButton>
        </div>
      </template>
    </UModal>
  </template>
</template>
