<script setup lang="ts">
import { appVersion } from '~/lib/services'

/**
 * "What's new" on the About page: CHANGELOG.md, parsed at build time (nuxt.config.ts). The installed
 * version is open, earlier ones are folded. Inline Markdown becomes text, bold and code pieces, so no
 * HTML is injected.
 */
interface Entry {
  version: string
  date: string | null
  groups: { title: string; items: string[] }[]
}
declare const __BX_CHANGELOG__: Entry[]
const entries: Entry[] = __BX_CHANGELOG__

type Piece = { kind: 'text' | 'bold' | 'code'; text: string }
/** `code`, **bold** and [links](url) (shown as their text); everything else as written. */
function pieces(item: string): Piece[] {
  const out: Piece[] = []
  const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\([^)]+\)/g
  let last = 0
  for (const m of item.matchAll(pattern)) {
    if (m.index > last) out.push({ kind: 'text', text: item.slice(last, m.index) })
    if (m[1] !== undefined) out.push({ kind: 'code', text: m[1] })
    else if (m[2] !== undefined) out.push({ kind: 'bold', text: m[2] })
    else out.push({ kind: 'text', text: m[3] ?? '' })
    last = m.index + m[0].length
  }
  if (last < item.length) out.push({ kind: 'text', text: item.slice(last) })
  return out
}

const current = computed(() => entries.find((e) => e.version === appVersion) ?? entries[0] ?? null)
const older = computed(() => entries.filter((e) => e !== current.value && e.date !== null))
const dateFormat = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'long', day: 'numeric' })
const when = (e: Entry) => (e.date === null ? 'not released yet' : dateFormat.format(new Date(`${e.date}T12:00:00`)))
</script>

<template>
  <UCard v-if="current">
    <template #header>
      <div class="flex items-baseline justify-between gap-4">
        <h2 class="font-semibold">What's new in {{ current.version }}</h2>
        <span class="text-xs text-muted">{{ when(current) }}</span>
      </div>
    </template>

    <div class="flex flex-col gap-4 text-sm">
      <section v-for="g in current.groups" :key="g.title" class="flex flex-col gap-1.5">
        <h3 v-if="g.title" class="font-medium text-toned">{{ g.title }}</h3>
        <ul class="list-disc space-y-1 pl-5">
          <li v-for="(item, i) in g.items" :key="i">
            <template v-for="(p, j) in pieces(item)" :key="j">
              <strong v-if="p.kind === 'bold'">{{ p.text }}</strong>
              <code v-else-if="p.kind === 'code'" class="rounded bg-elevated px-1 text-xs">{{ p.text }}</code>
              <template v-else>{{ p.text }}</template>
            </template>
          </li>
        </ul>
      </section>

      <UCollapsible v-for="e in older" :key="e.version">
        <UButton color="neutral" variant="ghost" size="sm" trailing-icon="i-lucide-chevron-down" class="-mx-2.5">
          {{ e.version }} <span class="font-normal text-muted">· {{ when(e) }}</span>
        </UButton>
        <template #content>
          <div class="flex flex-col gap-3 pt-2">
            <section v-for="g in e.groups" :key="g.title" class="flex flex-col gap-1.5">
              <h3 v-if="g.title" class="font-medium text-toned">{{ g.title }}</h3>
              <ul class="list-disc space-y-1 pl-5">
                <li v-for="(item, i) in g.items" :key="i">
                  <template v-for="(p, j) in pieces(item)" :key="j">
                    <strong v-if="p.kind === 'bold'">{{ p.text }}</strong>
                    <code v-else-if="p.kind === 'code'" class="rounded bg-elevated px-1 text-xs">{{ p.text }}</code>
                    <template v-else>{{ p.text }}</template>
                  </template>
                </li>
              </ul>
            </section>
          </div>
        </template>
      </UCollapsible>
    </div>
  </UCard>
</template>
