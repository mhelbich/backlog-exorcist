// Screenshots of the demo library for the README, in docs/screenshots/, and cropped pictures for
// the in-app guide (pages/guide.vue), as WebP in public/guide/:
//
//   pnpm screenshots
//
// Starts the Nuxt dev server in demo mode (demo/demo.env) on port 3211, or uses one already running
// there, and drives the installed Microsoft Edge (or Chrome with BX_BROWSER=chrome) through
// playwright-core, so no browser is downloaded.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium, type Locator, type Page } from 'playwright-core'

const PORT = 3211
const BASE = `http://127.0.0.1:${PORT}`
const OUT = new URL('../../../docs/screenshots/', import.meta.url)
const GUIDE = new URL('../public/guide/', import.meta.url)
const fsPath = (url: URL) => url.pathname.replace(/^\/([A-Za-z]:)/, '$1')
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
  await page.screenshot({ path: fsPath(path) })
  console.log(`  ${name}.png`)
}

/**
 * A cropped picture for the guide: an element or a region of the page, converted to WebP in the
 * browser (Playwright only writes PNG and JPEG), so no image library is needed.
 */
async function guideShot(page: Page, name: string, target: Locator | { x: number; y: number; width: number; height: number }): Promise<void> {
  await imagesLoaded(page)
  const png = 'screenshot' in target ? await target.screenshot() : await page.screenshot({ clip: target })
  const webp = await page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d')?.drawImage(image, 0, 0)
    return canvas.toDataURL('image/webp', 0.9).split(',')[1] ?? ''
  }, png.toString('base64'))
  writeFileSync(fsPath(new URL(`${name}.webp`, GUIDE)), Buffer.from(webp, 'base64'))
  console.log(`  guide/${name}.webp`)
}

/** The card around a heading (Nuxt UI's UCard root). */
const cardOf = (page: Page, heading: string) => page.getByRole('heading', { name: heading }).locator('xpath=ancestor::*[@data-slot="root"][1]')

/** Pictures for the guide, one per section (pages/guide.vue). Dark theme, after the README shots. */
async function guide(page: Page): Promise<void> {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(`${BASE}/settings`)
  await page.getByRole('heading', { name: 'Steam Web API key' }).waitFor({ timeout: 120_000 })
  await guideShot(page, 'settings', page.locator('.max-w-2xl').first())

  await openLibrary(page)
  // Toolbar, views and the first rows, without the sidebar.
  await guideShot(page, 'library', { x: 224, y: 0, width: VIEWPORT.width - 224, height: 360 })

  // The wheel: press on a row and hold.
  const row = page.getByText('Stardew Valley', { exact: true }).first()
  const box = await row.boundingBox()
  if (box) {
    const x = box.x + 420
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.waitForTimeout(450)
    await guideShot(page, 'wheel', { x: x - 190, y: y - 170, width: 380, height: 340 })
    await page.keyboard.press('Escape')
    await page.mouse.up()
  }

  await page.getByRole('button', { name: 'Triage' }).click()
  await page.getByRole('dialog').waitFor()
  await page.waitForTimeout(800)
  await guideShot(page, 'triage', page.getByRole('dialog'))
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await page.getByRole('link', { name: 'Organize' }).click()
  await page.getByRole('heading', { name: 'Play status' }).waitFor()
  await guideShot(page, 'status', cardOf(page, 'Play status'))
  await cardOf(page, 'Rules').scrollIntoViewIfNeeded()
  await guideShot(page, 'rules', cardOf(page, 'Rules'))

  await page.getByRole('button', { name: /^Steam/ }).first().click()
  await page.getByRole('dialog').getByText('Redfall').first().waitFor()
  await page.waitForTimeout(800)
  await guideShot(page, 'outbox', page.getByRole('dialog'))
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
mkdirSync(GUIDE, { recursive: true })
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
  await guide(page)
} finally {
  await browser.close()
  if (server) stopServer(server)
}
