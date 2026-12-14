<script setup lang="ts">
import type { GameLogo, LibraryEntry, LogoPin } from '@backlog-exorcist/core'
import { library } from '~/lib/services'

/**
 * A game's library hero art with its logo placed like Steam places it, at the top of the game
 * details, and the name and subtitle as text below it. The layout is the same with or without a
 * logo: the logo only fades in over the art once it has loaded, so nothing moves. The name stays
 * as text because logos are often hard to read and can't be selected. The default slot sits on
 * top of the art (a close button, say).
 */
const props = withDefaults(defineProps<{ entry: LibraryEntry; subtitle?: string }>(), { subtitle: '' })

// Stored logos come right away; a missing one is looked up in the Steam client when it runs in
// debug mode. Without one, the art shows alone.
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
      <!-- One gradient for every game: it only softens the edge towards the text below. -->
      <div class="absolute inset-0" style="background: linear-gradient(to top, var(--ui-bg), transparent 30%)" />
      <div v-if="logo" class="pointer-events-none absolute inset-x-[4%] inset-y-[7%]">
        <img
          :key="logo.url"
          :src="logo.url"
          alt=""
          class="absolute object-contain transition-opacity duration-150"
          :class="[PINS[logo.position.pin], logoShown ? 'opacity-100' : 'opacity-0']"
          :style="{ width: `${logo.position.widthPct}%`, height: `${logo.position.heightPct}%` }"
          @load="logoShown = true"
          @error="logo = null"
        >
      </div>
      <slot />
    </div>
    <div class="flex flex-col gap-0.5 px-6 pb-2">
      <h2 class="text-xl font-semibold text-highlighted text-balance">{{ entry.game.name }}</h2>
      <p v-if="subtitle" class="text-sm text-toned">{{ subtitle }}</p>
    </div>
  </div>
</template>
