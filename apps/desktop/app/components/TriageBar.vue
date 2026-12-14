<script setup lang="ts">
import type { Mark } from '@backlog-exorcist/core'

/**
 * Triage's keys, at the bottom of the details panel: ← Junk, → Keep, ↓ skip, ↑ undo, O to open in
 * Steam, Esc to end. Mounted only while triage runs, so the shortcuts exist only then.
 */
/** junkHint, keepHint: what the mark makes the rules do in Steam ("hides in Steam"), or null. */
defineProps<{ canUndo: boolean; junkHint?: string | null; keepHint?: string | null }>()
const sentence = (text: string | null | undefined) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : '')
const emit = defineEmits<{ decide: [mark: Mark | null]; undo: []; end: []; openInSteam: [] }>()

/**
 * Keys that belong to something else first: the panel's tabs (← and → switch them), an open menu or
 * a text field. Their Esc closes the menu, not triage.
 */
const ownedElsewhere = (e?: KeyboardEvent) =>
  e?.target instanceof Element && e.target.closest('[role="tablist"], [role="menu"], [role="listbox"], input, textarea') !== null
const key = (action: () => void) => (e?: KeyboardEvent) => {
  if (!ownedElsewhere(e)) action()
}

defineShortcuts({
  arrowleft: key(() => emit('decide', 'junk')),
  arrowright: key(() => emit('decide', 'keep')),
  arrowdown: key(() => emit('decide', null)),
  arrowup: key(() => emit('undo')),
  o: key(() => emit('openInSteam')),
  escape: key(() => emit('end')),
})
</script>

<template>
  <!-- A click doesn't focus the buttons, so the keys keep going to the shortcuts. -->
  <div class="flex flex-wrap items-center justify-center gap-1.5 border-t border-default bg-default px-4 py-3">
    <UTooltip :text="sentence(junkHint)" :disabled="!junkHint">
      <UButton color="error" variant="soft" icon="i-lucide-ghost" @mousedown.prevent @click="emit('decide', 'junk')">
        Junk <UIcon v-if="junkHint" name="i-lucide-folder-sync" class="size-3.5 opacity-70" /> <UKbd value="arrowleft" />
      </UButton>
    </UTooltip>
    <UButton color="neutral" variant="soft" icon="i-lucide-skip-forward" @mousedown.prevent @click="emit('decide', null)">Skip <UKbd value="arrowdown" /></UButton>
    <UButton color="neutral" variant="soft" icon="i-lucide-undo-2" :disabled="!canUndo" @mousedown.prevent @click="emit('undo')">Undo <UKbd value="arrowup" /></UButton>
    <UTooltip :text="sentence(keepHint)" :disabled="!keepHint">
      <UButton color="success" variant="soft" icon="i-lucide-heart" @mousedown.prevent @click="emit('decide', 'keep')">
        Keep <UIcon v-if="keepHint" name="i-lucide-folder-sync" class="size-3.5 opacity-70" /> <UKbd value="arrowright" />
      </UButton>
    </UTooltip>
    <USeparator orientation="vertical" class="mx-1 h-6" />
    <UButton color="neutral" variant="ghost" icon="i-lucide-external-link" @mousedown.prevent @click="emit('openInSteam')">Steam <UKbd value="O" /></UButton>
  </div>
</template>
