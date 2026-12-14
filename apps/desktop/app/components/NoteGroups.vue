<script setup lang="ts">
import { notePieces, type NoteGroup } from '~/lib/notes'

/** Release notes as headed lists, for the About page and the update dialog. */
defineProps<{ groups: readonly NoteGroup[] }>()
</script>

<template>
  <div class="flex flex-col gap-3 text-sm">
    <section v-for="g in groups" :key="g.title" class="flex flex-col gap-1.5">
      <h3 v-if="g.title" class="font-medium text-toned">{{ g.title }}</h3>
      <ul class="list-disc space-y-1 pl-5">
        <li v-for="(item, i) in g.items" :key="i">
          <template v-for="(p, j) in notePieces(item)" :key="j">
            <strong v-if="p.kind === 'bold'">{{ p.text }}</strong>
            <code v-else-if="p.kind === 'code'" class="rounded bg-elevated px-1 text-xs">{{ p.text }}</code>
            <template v-else>{{ p.text }}</template>
          </template>
        </li>
      </ul>
    </section>
  </div>
</template>
