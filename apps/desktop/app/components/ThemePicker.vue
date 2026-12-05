<script setup lang="ts">
import palette from 'tailwindcss/colors'

const { settings, isDefault, set, reset } = useTheme()
const colorMode = useColorMode()

/** Swatch color straight from Tailwind's palette, so every option shows its real color. */
const swatch = (color: string) => ({ backgroundColor: (palette as unknown as Record<string, Record<string, string>>)[color]?.['500'] })
const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

const modes = [
  { value: 'system', label: 'System', icon: 'i-lucide-monitor' },
  { value: 'light', label: 'Light', icon: 'i-lucide-sun' },
  { value: 'dark', label: 'Dark', icon: 'i-lucide-moon' },
] as const
</script>

<template>
  <UPopover :content="{ align: 'end' }">
    <UButton icon="i-lucide-palette" color="neutral" variant="ghost" aria-label="Theme" />

    <template #content>
      <div class="flex w-80 flex-col gap-4 p-3 text-sm">
        <section class="flex flex-col gap-1.5">
          <h3 class="text-xs font-medium text-muted">Primary</h3>
          <div class="grid grid-cols-3 gap-1">
            <UButton
              v-for="c in PRIMARY_COLORS"
              :key="c"
              size="xs"
              color="neutral"
              :variant="settings.primary === c ? 'soft' : 'ghost'"
              @click="set({ primary: c })"
            >
              <span class="size-2.5 shrink-0 rounded-full" :style="swatch(c)" />
              {{ title(c) }}
            </UButton>
          </div>
        </section>

        <section class="flex flex-col gap-1.5">
          <h3 class="text-xs font-medium text-muted">Neutral</h3>
          <div class="grid grid-cols-3 gap-1">
            <UButton
              v-for="c in NEUTRAL_COLORS"
              :key="c"
              size="xs"
              color="neutral"
              :variant="settings.neutral === c ? 'soft' : 'ghost'"
              @click="set({ neutral: c })"
            >
              <span class="size-2.5 shrink-0 rounded-full" :style="swatch(c)" />
              {{ title(c) }}
            </UButton>
          </div>
        </section>

        <section class="flex flex-col gap-1.5">
          <h3 class="text-xs font-medium text-muted">Font</h3>
          <div class="grid grid-cols-3 gap-1">
            <UButton
              v-for="f in FONTS"
              :key="f.id"
              size="xs"
              color="neutral"
              :variant="settings.font === f.id ? 'soft' : 'ghost'"
              :style="f.family ? { fontFamily: `'${f.family}'` } : undefined"
              @click="set({ font: f.id })"
            >
              {{ f.label }}
            </UButton>
          </div>
        </section>

        <section class="flex flex-col gap-1.5">
          <h3 class="text-xs font-medium text-muted">Radius</h3>
          <div class="grid grid-cols-5 gap-1">
            <UButton
              v-for="r in RADII"
              :key="r"
              size="xs"
              color="neutral"
              class="justify-center"
              :variant="settings.radius === r ? 'soft' : 'ghost'"
              @click="set({ radius: r })"
            >
              {{ r }}
            </UButton>
          </div>
        </section>

        <section class="flex flex-col gap-1.5">
          <h3 class="text-xs font-medium text-muted">Mode</h3>
          <div class="grid grid-cols-3 gap-1">
            <UButton
              v-for="m in modes"
              :key="m.value"
              size="xs"
              color="neutral"
              :icon="m.icon"
              :variant="colorMode.preference === m.value ? 'soft' : 'ghost'"
              @click="colorMode.preference = m.value"
            >
              {{ m.label }}
            </UButton>
          </div>
        </section>

        <UButton
          size="xs"
          color="neutral"
          variant="outline"
          icon="i-lucide-rotate-ccw"
          class="justify-center"
          :disabled="isDefault"
          @click="reset"
        >
          Reset to defaults
        </UButton>
      </div>
    </template>
  </UPopover>
</template>
