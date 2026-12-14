/**
 * Demo mode (BX_DEMO=1): the app with a made-up library instead of Steam, for screenshots and
 * trying the UI in a browser. The real services run unchanged on fake ports: a Web API that answers
 * from captured store data (capture.json) and a Steam client fake from core's test fakes. Nothing
 * here reaches the network except the Steam CDN images in the captured URLs.
 */
import {
  accountIdOf,
  asSteamId64,
  createActivityLog,
  createLibraryService,
  createSteamSyncService,
  OWNERSHIP_FLAG,
  type AchievementSchema,
  type ClientApp,
  type SteamWebApi,
  type UserAchievements,
} from '@backlog-exorcist/core'
import { FakeSteamClientBridge, MemoryStorage } from '@backlog-exorcist/core/testing'
import rawCapture from './capture.json'
import { reviveCapture } from './capture-format.ts'
import { backupsFor } from '../app/lib/backups.ts'

declare const __BX_VERSION__: string
import { DEMO_CLIENT_APPS, DEMO_COLLECTIONS, DEMO_COUNTRY, DEMO_GAMES, DEMO_INSTALLED, DEMO_METACRITIC, type DemoGame, type DemoStatus } from './games.ts'

const STATUSES: readonly DemoStatus[] = ['Playing', 'Play next', 'On hold', 'Completed', 'Dropped']
const STEAM_ID = asSteamId64('76561198000000001')
const FAMILY_OWNER = 12345678
const DAY = 86_400_000

const capture = reviveCapture(rawCapture)
const now = Date.now()
const daysAgo = (days: number) => new Date(now - days * DAY)
const unixDaysAgo = (days: number) => Math.round((now - days * DAY) / 1000)
const byId = new Map(DEMO_GAMES.map((g) => [g.appId, g]))

/** The achievements a game's share unlocks: the most common ones first, as players tend to. */
function userAchievements(game: DemoGame, schema: AchievementSchema): UserAchievements {
  const achieved = game.achieved ?? 0
  const order = [...schema.achievements].sort((a, b) => (b.globalPercent ?? 0) - (a.globalPercent ?? 0))
  const count = achieved >= 1 ? order.length : Math.floor(order.length * achieved)
  const unlocked = new Set(order.slice(0, count).map((a) => a.key))
  // Spread over the time between getting the game and last playing it.
  const first = Math.min(game.addedDaysAgo - 1, (game.lastPlayedDaysAgo ?? 0) + 400)
  const last = game.lastPlayedDaysAgo ?? 0
  const at = (i: number) => daysAgo(first - ((first - last) * (i + 1)) / Math.max(1, count))
  const rank = new Map(order.map((a, i) => [a.key, i]))
  return {
    hash: schema.hash,
    achievements: schema.achievements.map((a) => ({ key: a.key, unlockedAt: unlocked.has(a.key) ? at(rank.get(a.key) ?? 0) : null, progress: null })),
    sets: schema.sets.map((s) => ({
      id: s.id,
      achievable: true,
      completed: schema.achievements.filter((a) => a.setId === s.id).every((a) => unlocked.has(a.key)),
    })),
  }
}

const api: SteamWebApi = {
  resolveVanityUrl: () => Promise.resolve(STEAM_ID),
  // The Web API leaves out games borrowed through Family Sharing; the client lists them.
  getOwnedGames: () =>
    Promise.resolve(
      DEMO_GAMES.filter((g) => g.acquisition !== 'family').map((g) => ({
        appId: g.appId,
        name: g.name,
        playtimeMinutes: Math.round(g.hours * 60),
        playtimeTwoWeeksMinutes: g.lastPlayedDaysAgo !== null && g.lastPlayedDaysAgo < 14 ? Math.min(Math.round(g.hours * 60), 600) : 0,
        lastPlayedAt: g.lastPlayedDaysAgo === null ? null : daysAgo(g.lastPlayedDaysAgo),
        iconHash: null,
      })),
    ),
  getStoreImages: (appIds) =>
    Promise.resolve(new Map(appIds.flatMap((id) => {
      const images = capture.apps[id]?.images
      return images ? [[id, images] as const] : []
    }))),
  getStoreDetails: (appIds) => Promise.resolve(new Map(appIds.map((id) => [id, capture.apps[id]?.details ?? null]))),
  getStoreNames: () => Promise.resolve({ tags: new Map(capture.tags), categories: new Map(capture.categories) }),
  getStoreMedia: (appId) => Promise.resolve(capture.apps[appId]?.media ?? null),
  getAchievementTotals: (_steamId, appIds) =>
    Promise.resolve(new Map(appIds.map((id) => [id, capture.apps[id]?.schema?.achievements.length ?? 0]))),
  getAchievementSchema: (appId) => Promise.resolve(capture.apps[appId]?.schema ?? null),
  getUserAchievements: (_steamId, appId) => {
    const game = byId.get(appId)
    const schema = capture.apps[appId]?.schema
    return Promise.resolve(game && schema ? userAchievements(game, schema) : null)
  },
  getPlayerAchievements: () => Promise.resolve({ kind: 'list', achievements: [] }),
}

function clientApp(g: DemoGame): ClientApp {
  const installed = DEMO_INSTALLED[g.appId]
  return {
    appId: g.appId,
    name: g.name,
    appType: 1,
    parentAppId: null,
    inLibrary: true,
    playtimeMinutes: Math.round(g.hours * 60),
    lastPlayedAt: g.lastPlayedDaysAgo === null ? null : unixDaysAgo(g.lastPlayedDaysAgo),
    purchasedAt: unixDaysAgo(g.addedDaysAgo),
    reviewPercent: capture.apps[g.appId]?.details?.review?.percent ?? null,
    metacriticScore: DEMO_METACRITIC[g.appId] ?? null,
    sizeOnDisk: installed === undefined ? null : Math.round(installed * 1024 ** 3),
    ownerAccountId: g.acquisition === 'family' ? FAMILY_OWNER : accountIdOf(STEAM_ID),
  }
}

const FLAGS: Record<DemoGame['acquisition'], number> = {
  paid: OWNERSHIP_FLAG.ownsLicense,
  claimed: OWNERSHIP_FLAG.ownsLicense | OWNERSHIP_FLAG.freeLicense,
  'free-to-play': OWNERSHIP_FLAG.ownsLicense | OWNERSHIP_FLAG.freeLicense,
  family: OWNERSHIP_FLAG.sharedLicense,
}

function createBridge(): FakeSteamClientBridge {
  const bridge = new FakeSteamClientBridge()
  bridge.country = DEMO_COUNTRY
  bridge.apps = [
    ...DEMO_GAMES.map(clientApp),
    ...DEMO_CLIENT_APPS.map((a): ClientApp => ({
      ...a, parentAppId: null, inLibrary: true, playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: unixDaysAgo(3000),
      reviewPercent: null, metacriticScore: null, sizeOnDisk: null, ownerAccountId: accountIdOf(STEAM_ID),
    })),
  ]
  for (const g of DEMO_GAMES) {
    if (g.hidden) bridge.hidden.add(g.appId)
    bridge.ownershipFlags.set(g.appId, { flags: FLAGS[g.acquisition], freeApp: g.acquisition === 'free-to-play' })
    const logo = capture.apps[g.appId]?.logo
    if (logo) bridge.logos.set(g.appId, logo)
  }
  const members = (name: string) => DEMO_GAMES.filter((g) => g.status === name || g.collections?.includes(name)).map((g) => g.appId)
  bridge.collections = [
    { id: 'favorite', name: 'Favorites', dynamic: false, editable: true, appIds: DEMO_GAMES.filter((g) => g.favorite).map((g) => g.appId) },
    ...[...STATUSES, ...DEMO_COLLECTIONS].map((name, i) => ({ id: `uc-demo${i}`, name, dynamic: false, editable: true, appIds: members(name) })),
  ]
  return bridge
}

export async function createDemoServices() {
  const storage = new MemoryStorage()
  const bridge = createBridge()
  const activity = createActivityLog({ storage })
  const library = createLibraryService({ api, storage, bridge, activity })
  const steamSync = createSteamSyncService({ bridge, library, storage, activity })

  // What a user would have done by now: connected, synced, marked a few games, set up statuses.
  await library.connectProfile(STEAM_ID)
  await library.refresh()
  await library.readFromSteam()
  await library.enrich()
  await library.syncOwnership()
  await library.syncAchievements()
  for (const mark of ['keep', 'junk'] as const) {
    await library.setMark(DEMO_GAMES.filter((g) => g.mark === mark).map((g) => g.appId), mark)
  }
  await steamSync.setupStatusGroup(STATUSES)
  // Something to review in the outbox: the junk rule asks to hide Redfall (ADR 0023), no run needed.

  let hasKey = true
  return {
    library,
    steamSync,
    activity,
    apiKeyStore: {
      has: () => Promise.resolve(hasKey),
      set: () => Promise.resolve(void (hasKey = true)),
      remove: () => Promise.resolve(void (hasKey = false)),
    },
    openGameInSteam: () => Promise.resolve(),
    openDataFolder: () => Promise.resolve(),
    // No file dialogs in a browser: a backup downloads; importing and automatic backups are desktop only.
    backup: backupsFor(storage, {
      save: (contents: string, fileName: string) => {
        const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([contents], { type: 'application/json' })), download: fileName })
        link.click()
        URL.revokeObjectURL(link.href)
        return Promise.resolve(true)
      },
      open: () => Promise.resolve(null),
      auto: () => Promise.resolve(false),
    }, __BX_VERSION__),
  }
}
