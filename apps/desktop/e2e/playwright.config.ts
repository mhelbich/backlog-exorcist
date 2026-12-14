import { defineConfig } from '@playwright/test'

/**
 * End-to-end tests against the generated demo (no Steam, no key, no Rust): `pnpm e2e` builds it and
 * runs them. They use the installed browser (Chrome in CI, Edge on Windows), so nothing is downloaded.
 */
const CI = process.env['CI'] !== undefined
const PORT = 3212

export default defineConfig({
  testDir: '.',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  retries: CI ? 1 : 0,
  ...(CI ? { workers: 2 } : {}),
  forbidOnly: CI,
  reporter: CI ? [['github'], ['html', { open: 'never', outputFolder: '../playwright-report' }]] : [['list']],
  outputDir: '../test-results',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: process.env['BX_BROWSER'] ?? (process.platform === 'win32' ? 'msedge' : 'chrome'),
    viewport: { width: 1600, height: 900 },
    locale: 'en-US',
    timezoneId: 'UTC',
    colorScheme: 'dark',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node e2e/serve.ts',
    cwd: '..',
    url: `http://127.0.0.1:${PORT}`,
    env: { PORT: String(PORT) },
    reuseExistingServer: !CI,
  },
})
