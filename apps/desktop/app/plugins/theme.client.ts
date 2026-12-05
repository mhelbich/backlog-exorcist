// Applies the saved theme (colors, radius, font) before the app mounts, so there's no flash of the defaults.
export default defineNuxtPlugin(() => {
  initTheme(useAppConfig())
})
