import { readFileSync } from 'node:fs'
import { parseChangelog } from '../../scripts/changelog'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }
// Release notes for the About page, parsed at build time (the section texts aren't needed there).
const changelog = parseChangelog(readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8')).map(({ version, date, groups }) => ({ version, date, groups }))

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
  // The demo builds into its own folder, so it runs next to `pnpm desktop` without touching its .nuxt.
  // A generated demo (the e2e tests) goes to .output-demo, never into the .output Tauri packages.
  ...(process.env['BX_DEMO'] === '1' ? { buildDir: '.nuxt-demo', nitro: { output: { dir: '.output-demo' } } } : {}),
  vite: {
    clearScreen: false,
    envPrefix: ['VITE_', 'TAURI_ENV_*'],
    server: { strictPort: true },
    // Demo mode (demo/services.ts): BX_DEMO=1 at build time; the demo code is dropped otherwise.
    // The app version for the About page, from package.json (ADR 0021).
    define: {
      __BX_DEMO__: JSON.stringify(process.env['BX_DEMO'] === '1'),
      __BX_VERSION__: JSON.stringify(version),
      __BX_CHANGELOG__: JSON.stringify(changelog),
    },
  },
})
