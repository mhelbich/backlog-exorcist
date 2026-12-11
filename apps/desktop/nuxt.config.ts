// Client-only SPA for Tauri (ADR 0001): no SSR, no server routes; `nuxt generate` emits static files.
export default defineNuxtConfig({
  compatibilityDate: '2026-12-01',
  ssr: false,
  modules: ['@nuxt/ui'],
  css: ['~/assets/css/main.css'],
  devtools: { enabled: false },
  telemetry: false,

  app: {
    head: { title: 'Backlog Exorcist' },
  },

  // Everything must work offline inside the webview: no web fonts, icons bundled at build time.
  ui: { fonts: false },
  icon: {
    provider: 'none',
    // The default scan skips .ts files; composables name icons too (useLibraryViews.ts).
    clientBundle: { scan: { globInclude: ['**/*.{vue,ts}'] } },
  },

  devServer: { host: '127.0.0.1', port: 3210 },
  ignore: ['**/src-tauri/**'],
  vite: {
    clearScreen: false,
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    server: { strictPort: true },
    // Demo mode (demo/services.ts): BX_DEMO=1 at build time; the demo code is dropped otherwise.
    define: { __BX_DEMO__: JSON.stringify(process.env['BX_DEMO'] === '1') },
  },
})
