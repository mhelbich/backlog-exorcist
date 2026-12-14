// Screenshots of the demo library for the README, in docs/screenshots/:
//
//   pnpm screenshots
//
// Starts the Nuxt dev server in demo mode (demo/demo.env) on port 3211, or uses one already running
// there, and drives the installed Microsoft Edge (or Chrome with BX_BROWSER=chrome) through
// playwright-core, so no browser is downloaded.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium, type Page } from 'playwright-core'

const PORT = 3211
const BASE = `http://127.0.0.1:${PORT}`
const OUT = new URL('../../../docs/screenshots/', import.meta.url)
// The app window's default size (tauri.conf.json).
const VIEWPORT = { width: 1600, height: 900 }

async function serverUp(): Promise<boolean> {
  try {
    return (await fetch(BASE)).ok
  } catch {
    return false
  }
}

async function startServer(): Promise<ChildProcess | null> {
  if (await serverUp()) return null
  console.log('Starting the demo dev server…')
  const server = spawn(`pnpm exec nuxt dev --port ${PORT} --dotenv demo/demo.env`, {
    cwd: new URL('..', import.meta.url),
    shell: true,
    stdio: 'ignore',
  })
  for (let i = 0; i < 120; i++) {
    if (await serverUp()) return server
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
  stopServer(server)
  throw new Error('The dev server did not start within two minutes.')
}

function stopServer(server: ChildProcess): void {
  if (server.pid === undefined) return
  // shell: true starts a process tree; on Windows only taskkill ends all of it.
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' })
  else server.kill()
}

/** Until every image in view has loaded (game art from the Steam CDN). */
async function imagesLoaded(page: Page): Promise<void> {
  await page.waitForFunction(() => [...document.images].every((img) => img.complete), undefined, { timeout: 30_000 })
  await page.waitForTimeout(600)
}

async function shot(page: Page, name: string): Promise<void> {
  await imagesLoaded(page)
  const path = new URL(`${name}.png`, OUT)
  await page.screenshot({ path: path.pathname.replace(/^\/([A-Za-z]:)/, '$1') })
  console.log(`  ${name}.png`)
}

async function openLibrary(page: Page): Promise<void> {
  await page.goto(`${BASE}/`)
  await page.getByText('Team Fortress 2', { exact: true }).waitFor({ timeout: 120_000 })
}

/** Opens a game's details from its name in the table, found through the search. */
async function openDetails(page: Page, name: string): Promise<void> {
  await page.getByPlaceholder('Search games').fill(name)
  await page.getByText(name, { exact: true }).first().click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(800)
}

async function run(page: Page, scheme: 'dark' | 'light'): Promise<void> {
  const suffix = scheme === 'dark' ? '' : '-light'
  await page.emulateMedia({ colorScheme: scheme })

  await openLibrary(page)
  await shot(page, `library${suffix}`)
  if (scheme === 'light') return

  await openDetails(page, 'Deep Rock Galactic')
  await shot(page, 'details')
  await page.getByRole('tab', { name: 'Achievements' }).click()
  await shot(page, 'achievements')
  await page.keyboard.press('Escape')

  await openLibrary(page)
  await page.getByRole('button', { name: 'Triage' }).click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(800)
  await shot(page, 'triage')
  await page.keyboard.press('Escape')

  await page.goto(`${BASE}/organize`)
  await page.getByRole('heading', { name: 'Play status' }).waitFor()
  await shot(page, 'organize')

  // The outbox, opened from the sidebar over the library (ADR 0024).
  await openLibrary(page)
  await page.getByRole('link', { name: 'Steam' }).or(page.getByRole('button', { name: /^Steam/ })).first().click()
  await page.getByRole('dialog').getByText('Redfall').first().waitFor()
  await page.waitForTimeout(800)
  await shot(page, 'outbox')
}

mkdirSync(OUT, { recursive: true })
const server = await startServer()
const browser = await chromium.launch({ channel: process.env['BX_BROWSER'] === 'chrome' ? 'chrome' : 'msedge' })
try {
  const page = await browser.newPage({ viewport: VIEWPORT, locale: 'en-US', timezoneId: 'UTC' })
  // Edge's Intl follows the Windows regional format even with an emulated locale (en-DE gives
  // "1.800"); the app formats with the default locale, so make that en-US for the screenshots.
  await page.addInitScript(() => {
    const locale = (value: Intl.LocalesArgument) => value ?? 'en-US'
    const { NumberFormat, DateTimeFormat } = Intl
    Intl.NumberFormat = function (locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
      return new NumberFormat(locale(locales), options)
    } as typeof Intl.NumberFormat
    Intl.DateTimeFormat = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
      return new DateTimeFormat(locale(locales), options)
    } as typeof Intl.DateTimeFormat
    Number.prototype.toLocaleString = function (this: number, locales?: Intl.LocalesArgument, options?: Intl.NumberFormatOptions) {
      return new NumberFormat(locale(locales), options).format(this)
    }
  })
  console.log('Taking screenshots…')
  await run(page, 'dark')
  await run(page, 'light')
} finally {
  await browser.close()
  if (server) stopServer(server)
}
