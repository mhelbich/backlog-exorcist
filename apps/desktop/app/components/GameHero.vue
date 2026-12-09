<script setup lang="ts">
import type { GameLogo, LibraryEntry, LogoPin } from '@backlog-exorcist/core'
import { library } from '~/lib/services'

/**
 * A game's library hero art with its logo placed like Steam places it, or the name when there's
 * no logo, at the top of the game details. The default slot sits on top of the art
 * (a close button, say).
 */
const props = withDefaults(defineProps<{ entry: LibraryEntry; subtitle?: string }>(), { subtitle: '' })

// Stored logos show right away; a missing one is looked up in the Steam client when it runs in
// debug mode, else the name shows.
const logo = ref<GameLogo | null>(null)
const logoShown = ref(false)
/** Box and image alignment per pin; literal classes, so Tailwind sees them. */
const PINS: Record<LogoPin, string> = {
  BottomLeft: 'bottom-0 left-0 object-left-bottom',
  UpperLeft: 'top-0 left-0 object-left-top',
  CenterCenter: 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 object-center',
  UpperCenter: 'top-0 left-1/2 -translate-x-1/2 object-top',
  BottomCenter: 'bottom-0 left-1/2 -translate-x-1/2 object-bottom',
}

// The hero art may 404 (legacy URL); then the store header stands in, and without that a plain surface.
const heroFailed = ref(false)
const headerFailed = ref(false)

watch(
  () => props.entry.game.appId,
  async (appId) => {
    heroFailed.value = false
    headerFailed.value = false
    logo.value = null
    logoShown.value = false
    const found = await library.getLogo(appId)
    if (props.entry.game.appId === appId) logo.value = found
  },
  { immediate: true },
)

const heroSrc = computed(() => {
  const images = props.entry.images
  if (!heroFailed.value && images.hero) return images.hero
  return headerFailed.value ? null : images.header
})
function onHeroError() {
  if (!heroFailed.value && props.entry.images.hero) heroFailed.value = true
  else headerFailed.value = true
}
</script>

<template>
  <div class="flex shrink-0 flex-col">
    <div class="relative h-52 overflow-hidden bg-elevated">
      <img v-if="heroSrc" :src="heroSrc" alt="" class="size-full object-cover" @error="onHeroError">
      <div
        class="absolute inset-0"
        :style="{
          background: logoShown
            ? 'linear-gradient(to top, var(--ui-bg), transparent 18%)'
            : 'linear-gradient(to top, var(--ui-bg) 8%, color-mix(in oklab, var(--ui-bg) 55%, transparent) 50%, transparent)',
        }"
      />
      <div v-if="logo" class="pointer-events-none absolute inset-x-[4%] inset-y-[7%]">
        <img
          v-show="logoShown"
          :key="logo.url"
          :src="logo.url"
          alt=""
          class="absolute object-contain"
          :class="PINS[logo.position.pin]"
          :style="{ width: `${logo.position.widthPct}%`, height: `${logo.position.heightPct}%` }"
          @load="logoShown = true"
          @error="logo = null"
        >
      </div>
      <slot />
      <div v-if="!logoShown" class="absolute inset-x-6 bottom-4 flex flex-col gap-1">
        <h2 class="text-2xl font-semibold text-highlighted text-balance">{{ entry.game.name }}</h2>
        <p v-if="subtitle" class="text-sm text-toned">{{ subtitle }}</p>
      </div>
    </div>
    <div v-if="logoShown" class="px-6 pb-2">
      <h2 class="sr-only">{{ entry.game.name }}</h2>
      <p v-if="subtitle" class="text-sm text-toned">{{ subtitle }}</p>
    </div>
  </div>
</template>
