<script setup lang="ts">
import { WHEEL_INNER, WHEEL_OUTER, type WheelColor, type WheelSegment } from '~/composables/useRowWheel'

/**
 * The wheel itself (useRowWheel does the pointer work): a ring of segments around a center that
 * cancels. Only drawn; it takes no pointer events, the gesture tracks the pointer on the window.
 */
const props = defineProps<{
  open: boolean
  x: number
  y: number
  segments: readonly WheelSegment[]
  activeId: string | null
  /** What it applies to: a game's name or "3 games". */
  subject: string
}>()

const SIZE = WHEEL_OUTER * 2 + 4
const C = SIZE / 2
/** A small gap between segments, in degrees. */
const GAP = 1.5

// Literal classes, so Tailwind sees them.
const FILL: Record<WheelColor, string> = {
  primary: 'fill-primary/15',
  info: 'fill-info/15',
  success: 'fill-success/15',
  warning: 'fill-warning/15',
  error: 'fill-error/15',
  neutral: 'fill-(--ui-bg-accented)/70',
}
const FILL_ACTIVE: Record<WheelColor, string> = {
  primary: 'fill-primary/45',
  info: 'fill-info/45',
  success: 'fill-success/45',
  warning: 'fill-warning/45',
  error: 'fill-error/45',
  neutral: 'fill-(--ui-bg-accented)',
}
const TEXT: Record<WheelColor, string> = {
  primary: 'text-primary',
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
  neutral: 'text-highlighted',
}
const DOT: Record<WheelColor, string> = {
  primary: 'bg-primary',
  info: 'bg-info',
  success: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-error',
  neutral: 'bg-accented',
}

const rad = (deg: number) => (deg * Math.PI) / 180
const at = (deg: number, r: number) => [C + r * Math.cos(rad(deg)), C + r * Math.sin(rad(deg))] as const

function sector(from: number, to: number) {
  const a = from + GAP / 2
  const b = to - GAP / 2
  const large = b - a > 180 ? 1 : 0
  const [x1, y1] = at(a, WHEEL_OUTER)
  const [x2, y2] = at(b, WHEEL_OUTER)
  const [x3, y3] = at(b, WHEEL_INNER + 3)
  const [x4, y4] = at(a, WHEEL_INNER + 3)
  return `M${x1} ${y1} A${WHEEL_OUTER} ${WHEEL_OUTER} 0 ${large} 1 ${x2} ${y2} L${x3} ${y3} A${WHEEL_INNER + 3} ${WHEEL_INNER + 3} 0 ${large} 0 ${x4} ${y4}Z`
}

const parts = computed(() =>
  props.segments.map((s) => {
    const [x, y] = at((s.from + s.to) / 2, (WHEEL_INNER + WHEEL_OUTER) / 2 + 4)
    return { ...s, path: sector(s.from, s.to), x, y, active: s.id === props.activeId }
  }),
)
const active = computed(() => props.segments.find((s) => s.id === props.activeId) ?? null)
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition duration-100 ease-out"
      enter-from-class="scale-90 opacity-0"
      leave-active-class="transition duration-75 ease-in"
      leave-to-class="scale-95 opacity-0"
    >
      <div
        v-if="open"
        class="pointer-events-none fixed z-50 select-none"
        :style="{ left: `${x - C}px`, top: `${y - C}px`, width: `${SIZE}px`, height: `${SIZE}px` }"
        role="menu"
        :aria-label="`Actions for ${subject}`"
      >
        <svg :width="SIZE" :height="SIZE" class="absolute inset-0 overflow-visible drop-shadow-xl">
          <circle :cx="C" :cy="C" :r="WHEEL_OUTER" class="fill-(--ui-bg)/85 stroke-(--ui-border)" />
          <path
            v-for="p in parts"
            :key="p.id"
            :d="p.path"
            class="transition-colors duration-75"
            :class="[p.active ? FILL_ACTIVE[p.color] : FILL[p.color], p.disabled ? 'opacity-40' : '']"
          />
          <circle :cx="C" :cy="C" :r="WHEEL_INNER" class="fill-(--ui-bg-elevated) stroke-(--ui-border)" />
        </svg>

        <div
          v-for="p in parts"
          :key="p.id"
          class="absolute flex -translate-x-1/2 -translate-y-1/2 items-center justify-center transition-transform duration-75"
          :class="[p.active ? 'scale-125' : '', p.disabled ? 'opacity-40' : '']"
          :style="{ left: `${p.x}px`, top: `${p.y}px` }"
          role="menuitem"
          :aria-label="p.label"
        >
          <UIcon v-if="p.icon" :name="p.icon" class="size-5" :class="TEXT[p.color]" />
          <span v-else class="size-3 rounded-full" :class="DOT[p.color]" />
          <!-- The game already has it: choosing it removes it. -->
          <UIcon v-if="p.current" name="i-lucide-check" class="absolute -right-2.5 -top-2 size-3 text-highlighted" />
        </div>

        <!-- Center: what releasing here does. -->
        <div class="absolute inset-0 flex flex-col items-center justify-center text-center">
          <div class="flex w-17 flex-col items-center leading-tight">
            <span class="w-full truncate text-xs font-medium" :class="active ? TEXT[active.color] : 'text-muted'">
              {{ active?.label ?? 'Cancel' }}
            </span>
            <span v-if="active?.current" class="text-[10px] text-muted">remove</span>
          </div>
        </div>

        <!-- What it applies to, above the wheel. -->
        <div class="absolute inset-x-0 -top-8 flex justify-center">
          <span class="max-w-80 truncate rounded-md border border-default bg-elevated px-2 py-0.5 text-xs text-highlighted shadow-sm">
            {{ subject }}
          </span>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
