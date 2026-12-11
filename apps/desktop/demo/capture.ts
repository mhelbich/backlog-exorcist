// Captures public store data for the demo library (games.ts) into capture.json, once; the demo
// and the screenshots then run without network or key. Uses core's own Web API client, so the
// data is parsed exactly like in the app. Needs STEAM_API_KEY in .env (for achievement lists).
//
//   pnpm demo:capture
//
// Logos aren't in the store's data (docs/steam-integration.md); they're taken from the desktop
// app's logo cache when it has them (public CDN URLs only). Games without one show their name.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createFetchHttpClient, envApiKey } from '@backlog-exorcist/adapters/node'
import { createSteamWebApi, type ClientAppLogo, type StoreMedia } from '@backlog-exorcist/core'
import { DEMO_COUNTRY, DEMO_GAMES } from './games.ts'
import type { DemoCapture } from './capture-format.ts'

const MAX_SCREENSHOTS = 8
const MAX_TRAILERS = 2

interface CachedLogo {
  readonly logo: { readonly url: string; readonly position: { readonly pin: string; readonly widthPct: number; readonly heightPct: number } } | null
}

/** The desktop app's logo cache, under the current or the old app identifier. */
function readLogoCache(): Record<string, CachedLogo | undefined> {
  const appData = process.env['APPDATA'] ?? join(process.env['HOME'] ?? '', '.local', 'share')
  let found: Record<string, CachedLogo | undefined> = {}
  for (const id of ['de.mhelbich.backlog-exorcist', 'dev.helbich.backlog-exorcist']) {
    const file = join(appData, id, 'data', 'steam.logos.v1.json')
    if (existsSync(file)) found = { ...(JSON.parse(readFileSync(file, 'utf8')) as Record<string, CachedLogo>), ...found }
  }
  return found
}

const logoCache = readLogoCache()
const api = createSteamWebApi({ http: createFetchHttpClient(), apiKey: envApiKey() })
const appIds = DEMO_GAMES.map((g) => g.appId)

console.log(`Capturing ${appIds.length} games…`)
const [images, details, names] = await Promise.all([
  api.getStoreImages(appIds),
  api.getStoreDetails(appIds, DEMO_COUNTRY),
  api.getStoreNames(),
])

const apps: Record<number, DemoCapture['apps'][number]> = {}
for (const appId of appIds) {
  const [media, schema] = await Promise.all([
    api.getStoreMedia(appId).catch(() => null),
    api.getAchievementSchema(appId).catch(() => null),
  ])
  apps[appId] = {
    images: images.get(appId) ?? null,
    details: details.get(appId) ?? null,
    media: trimMedia(media),
    schema,
    logo: cachedLogo(appId),
  }
  const name = details.get(appId) ? '' : '  (unknown to the store)'
  console.log(`  ${appId}${name}: ${schema?.achievements.length ?? 0} achievements, ${media?.screenshots.length ?? 0} screenshots`)
}

const capture: DemoCapture = {
  capturedAt: new Date().toISOString(),
  country: DEMO_COUNTRY,
  tags: [...names.tags],
  categories: [...names.categories],
  apps,
}
const out = new URL('./capture.json', import.meta.url)
writeFileSync(out, `${JSON.stringify(capture)}\n`)
console.log(`Wrote ${out.pathname}`)

function trimMedia(media: StoreMedia | null): StoreMedia | null {
  if (media === null) return null
  return { screenshots: media.screenshots.slice(0, MAX_SCREENSHOTS), trailers: media.trailers.slice(0, MAX_TRAILERS) }
}

/** The logo from the desktop app's cache, turned back into what the Steam client answers. */
function cachedLogo(appId: number): ClientAppLogo | null {
  const entry = logoCache[String(appId)]
  const url = entry?.logo?.url
  if (url === undefined || entry?.logo == null) return null
  const match = /\/apps\/\d+\/([^?]+)(?:\?t=(\d+))?$/.exec(url)
  if (!match?.[1]) return null
  const { pin, widthPct, heightPct } = entry.logo.position
  return { file: match[1], assetTime: match[2] === undefined ? null : Number(match[2]), pinned: pin, widthPct, heightPct }
}
