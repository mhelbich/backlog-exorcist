import type { AppConfig } from 'nuxt/schema'

/**
 * Personal theme: accent and neutral palette, corner radius and font, like the picker on ui.nuxt.com.
 * Defaults come from app.config.ts; the user's choice is kept in localStorage (a UI preference, not
 * library data, so it stays out of core) and applied before the first render by plugins/theme.client.ts.
 * Color mode (light/dark/system) is handled by Nuxt UI's useColorMode and stored by it.
 */

export const PRIMARY_COLORS = [
  'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan',
  'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
] as const
export const NEUTRAL_COLORS = ['slate', 'gray', 'zinc', 'neutral', 'stone', 'mauve', 'olive', 'mist', 'taupe'] as const
/** rem; Nuxt UI derives every rounded-* size from --ui-radius. */
export const RADII = [0, 0.125, 0.25, 0.375, 0.5] as const

/** Bundled with @fontsource-variable (imported in main.css): the webview has no network fonts. */
export const FONTS = [
  { id: 'system', label: 'System', family: null },
  { id: 'inter', label: 'Inter', family: 'Inter Variable' },
  { id: 'public-sans', label: 'Public Sans', family: 'Public Sans Variable' },
  { id: 'dm-sans', label: 'DM Sans', family: 'DM Sans Variable' },
  { id: 'geist', label: 'Geist', family: 'Geist Variable' },
  { id: 'outfit', label: 'Outfit', family: 'Outfit Variable' },
] as const

export type PrimaryColor = (typeof PRIMARY_COLORS)[number]
export type NeutralColor = (typeof NEUTRAL_COLORS)[number]
export type Radius = (typeof RADII)[number]
export type FontId = (typeof FONTS)[number]['id']

export interface ThemeSettings {
  primary: PrimaryColor
  neutral: NeutralColor
  radius: Radius
  font: FontId
}

const STORAGE_KEY = 'bx.theme.v1'
const FALLBACK_STACK = 'ui-sans-serif, system-ui, sans-serif'

const settings = reactive<ThemeSettings>({ primary: 'violet', neutral: 'zinc', radius: 0.25, font: 'system' })
let defaults: ThemeSettings = { ...settings }
let appConfig: AppConfig | null = null

function includes<T extends string | number>(list: readonly T[], value: unknown): value is T {
  return (list as readonly unknown[]).includes(value)
}

/** Stored values are checked one by one; anything unknown keeps its default. */
function parse(raw: string | null): Partial<ThemeSettings> {
  try {
    const value: unknown = raw === null ? null : JSON.parse(raw)
    if (value === null || typeof value !== 'object') return {}
    const v = value as Record<string, unknown>
    const out: Partial<ThemeSettings> = {}
    if (includes(PRIMARY_COLORS, v['primary'])) out.primary = v['primary']
    if (includes(NEUTRAL_COLORS, v['neutral'])) out.neutral = v['neutral']
    if (includes(RADII, v['radius'])) out.radius = v['radius']
    if (includes(FONTS.map((f) => f.id), v['font'])) out.font = v['font']
    return out
  } catch {
    return {}
  }
}

function apply() {
  if (appConfig) {
    appConfig.ui.colors.primary = settings.primary
    appConfig.ui.colors.neutral = settings.neutral
  }
  const root = document.documentElement.style
  root.setProperty('--ui-radius', `${settings.radius}rem`)
  const family = FONTS.find((f) => f.id === settings.font)?.family ?? null
  if (family === null) root.removeProperty('--font-sans')
  else root.setProperty('--font-sans', `'${family}', ${FALLBACK_STACK}`)
}

function save() {
  const changed = (Object.keys(settings) as (keyof ThemeSettings)[]).some((k) => settings[k] !== defaults[k])
  if (changed) localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  else localStorage.removeItem(STORAGE_KEY)
}

/** Called once from the client plugin, before the app mounts. */
export function initTheme(config: AppConfig) {
  appConfig = config
  const colors = config.ui.colors
  defaults = {
    primary: includes(PRIMARY_COLORS, colors.primary) ? colors.primary : settings.primary,
    neutral: includes(NEUTRAL_COLORS, colors.neutral) ? colors.neutral : settings.neutral,
    radius: 0.25,
    font: 'system',
  }
  Object.assign(settings, defaults, parse(localStorage.getItem(STORAGE_KEY)))
  apply()
}

export function useTheme() {
  return {
    settings: readonly(settings),
    isDefault: computed(() => (Object.keys(settings) as (keyof ThemeSettings)[]).every((k) => settings[k] === defaults[k])),
    set(patch: Partial<ThemeSettings>) {
      Object.assign(settings, patch)
      apply()
      save()
    },
    reset() {
      Object.assign(settings, defaults)
      apply()
      save()
    },
    /** The settings as a plain object, for backups. */
    snapshot: (): ThemeSettings => ({ ...settings }),
    /** Restores settings from a backup; values that aren't valid fall back to the defaults. */
    restore(raw: unknown) {
      Object.assign(settings, defaults, parse(raw === null || raw === undefined ? null : JSON.stringify(raw)))
      apply()
      save()
    },
  }
}
