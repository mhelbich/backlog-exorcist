<script setup lang="ts">
import type { StoreMedia } from '@backlog-exorcist/core'
import { library } from '~/lib/services'

/**
 * What a game looks like: the store's trailer previews (short, silent, looping) and screenshots, one
 * large and the rest as thumbnails. Loaded from the store when the details open, once per session.
 * Arrow keys aren't used here: triage owns them.
 *
 * - strip: in the details' Overview, thumbnails in a row that scrolls sideways
 * - stage: beside the details when the window has room, thumbnails wrapping below the viewer
 */
const props = withDefaults(defineProps<{ appId: number; layout?: 'strip' | 'stage' }>(), { layout: 'strip' })

const media = ref<StoreMedia | null>(null)
const loading = ref(false)
/** Index into `items`. */
const selected = ref(0)

watch(
  () => props.appId,
  async (appId) => {
    media.value = null
    selected.value = 0
    loading.value = true
    const found = await library.getMedia(appId)
    if (props.appId !== appId) return
    media.value = found
    loading.value = false
  },
  { immediate: true },
)

type Item =
  | { kind: 'trailer'; key: string; thumb: string | null; webm: string | null; mp4: string | null; poster: string | null; name: string }
  | { kind: 'screenshot'; key: string; thumb: string; full: string }

const items = computed<Item[]>(() => [
  ...(media.value?.trailers ?? []).map((t, i): Item => ({ kind: 'trailer', key: `t${i}`, thumb: t.poster, ...t })),
  ...(media.value?.screenshots ?? []).map((s, i): Item => ({ kind: 'screenshot', key: `s${i}`, ...s })),
])
const current = computed(() => items.value[selected.value] ?? null)
</script>

<template>
  <USkeleton v-if="loading" class="aspect-video w-full rounded-lg" />
  <section v-else-if="current" class="flex flex-col gap-2" aria-label="Trailers and screenshots">
    <div class="relative aspect-video overflow-hidden rounded-lg bg-elevated">
      <video
        v-if="current.kind === 'trailer'"
        :key="current.key"
        :poster="current.poster ?? undefined"
        class="size-full object-cover"
        autoplay
        muted
        loop
        playsinline
      >
        <source v-if="current.webm" :src="current.webm" type="video/webm">
        <source v-if="current.mp4" :src="current.mp4" type="video/mp4">
      </video>
      <img v-else :key="current.key" :src="current.full" alt="" class="size-full object-cover">
    </div>
    <div :class="layout === 'stage' ? 'grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2' : 'flex gap-1.5 overflow-x-auto pb-1'">
      <button
        v-for="(item, i) in items"
        :key="item.key"
        type="button"
        class="relative aspect-video shrink-0 overflow-hidden rounded-md bg-elevated ring-2 transition"
        :class="[layout === 'stage' ? 'w-full' : 'w-28', i === selected ? 'ring-primary' : 'opacity-70 ring-transparent hover:opacity-100']"
        :aria-label="item.kind === 'trailer' ? `Trailer: ${item.name}` : `Screenshot ${i + 1}`"
        @mousedown.prevent
        @click="selected = i"
      >
        <img v-if="item.thumb" :src="item.thumb" alt="" loading="lazy" class="size-full object-cover">
        <UIcon v-if="item.kind === 'trailer'" name="i-lucide-play" class="absolute inset-0 m-auto size-6 text-white drop-shadow" />
      </button>
    </div>
  </section>
</template>
