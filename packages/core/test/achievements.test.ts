import { beforeEach, describe, expect, it } from 'vitest'
import {
  achievementListDue,
  createLibraryService,
  createSteamWebApi,
  isMultiplayerMode,
  looksMultiplayer,
  parseAchievementTotals,
  parseGlobalAchievementPercentages,
  parsePlayerAchievements,
  summarizeAchievements,
  type AchievementRecord,
  type Clock,
  type LibraryService,
  type SteamId64,
} from '../src/index.ts'
import { FakeHttpClient, MemoryStorage } from '../src/testing/fakes.ts'
import {
  achievementTotalsResponse,
  noStatsResponse,
  privateGameResponse,
  portalAchievementsResponse,
  warframeAchievementsResponse,
  warframeGlobalResponse,
} from './fixtures/achievements.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const DAY = 24 * 60 * 60 * 1000
const steamId = TEST_STEAM_ID as SteamId64
const WARFRAME = 230410
const ORI = 1057090
const PORTAL = 400

describe('achievement responses', () => {
  it('reads totals, with 0 for games that have none', () => {
    expect(parseAchievementTotals(achievementTotalsResponse)).toEqual(
      new Map([
        [WARFRAME, 3],
        [ORI, 5],
        [PORTAL, 2],
        [999999, 0],
      ]),
    )
    expect(() => parseAchievementTotals({ response: {} })).toThrow(expect.objectContaining({ kind: 'invalid-response' }) as Error)
  })

  it('reads the player list with unlock times, locked ones as null', () => {
    const list = parsePlayerAchievements(warframeAchievementsResponse)
    expect(list.map((a) => [a.id, a.unlockedAt])).toEqual([
      ['FIRST_STEPS', new Date(1764000000 * 1000)],
      ['RANKED_WIN', null],
      ['THE_END', null],
    ])
    expect(list[1]).toMatchObject({ name: 'Champion', description: 'Win a ranked PvP match' })
    expect(parsePlayerAchievements(noStatsResponse)).toEqual([])
  })

  it('reads global shares given as strings', () => {
    expect(parseGlobalAchievementPercentages(warframeGlobalResponse).get('RANKED_WIN')).toBe(3.2)
    expect(parseGlobalAchievementPercentages({})).toEqual(new Map())
  })

  it('maps "no stats" and private games to answers instead of errors, without leaking the key', async () => {
    const http = new FakeHttpClient().on((url) => {
      const app = url.searchParams.get('appid')
      if (url.pathname.includes('GetPlayerAchievements') && app === '233860') return { status: 400, body: noStatsResponse }
      if (url.pathname.includes('GetPlayerAchievements') && app === '2139460') return { status: 403, body: privateGameResponse }
      if (url.pathname.includes('GetPlayerAchievements')) return { status: 403, body: null }
      if (url.pathname.includes('GetGlobalAchievementPercentagesForApp')) return { status: 403, body: {} }
      return undefined
    })
    const api = createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) })
    await expect(api.getPlayerAchievements(steamId, 233860)).resolves.toEqual({ kind: 'none' })
    await expect(api.getPlayerAchievements(steamId, 2139460)).resolves.toEqual({ kind: 'private' })
    // A 403 without Steam's playerstats error is a rejected key.
    await expect(api.getPlayerAchievements(steamId, 1)).rejects.toMatchObject({ kind: 'unauthorized' })
    await expect(api.getGlobalAchievementPercentages(233860)).resolves.toEqual(new Map())
    // Other failures still throw, and never with the URL.
    const failing = createSteamWebApi({ http: new FakeHttpClient(), apiKey: () => Promise.resolve(TEST_KEY) })
    const error = await failing.getPlayerAchievements(steamId, 1).catch((e: unknown) => e)
    expect(String(error)).not.toContain(TEST_KEY)
  })

  it('batches totals by 100 app IDs', async () => {
    const http = new FakeHttpClient().on(() => ({ status: 200, body: { response: { games: [] } } }))
    const api = createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) })
    await api.getAchievementTotals(steamId, Array.from({ length: 250 }, (_, i) => i + 1))
    expect(http.requests.map((u) => [...u.searchParams.keys()].filter((k) => k.startsWith('appids[')).length)).toEqual([100, 100, 50])
    expect(http.requests[0]?.searchParams.get('max_achievements')).toBe('0')
  })
})

describe('achievement rules', () => {
  const now = new Date('2026-12-08T12:00:00Z')
  const played = { playtimeMinutes: 60, lastPlayedAt: new Date('2026-12-01T00:00:00Z') }
  const unplayed = { playtimeMinutes: 0, lastPlayedAt: null }
  const record = (over: Partial<AchievementRecord> = {}): AchievementRecord => ({
    total: 2,
    checkedAt: now,
    fetchedAt: new Date('2026-12-05T00:00:00Z'),
    achievements: [
      { id: 'a', name: 'A', description: '', unlockedAt: new Date('2026-12-01T00:00:00Z'), globalPercent: 50 },
      { id: 'b', name: 'Online', description: 'Win 10 online matches', unlockedAt: null, globalPercent: 4.5 },
    ],
    private: false,
    ...over,
  })

  it('fetches a list only for played games with achievements, again when played since or out of step', () => {
    expect(achievementListDue(undefined, played, now)).toBe(false)
    expect(achievementListDue(record({ total: 0 }), played, now)).toBe(false)
    expect(achievementListDue(record({ fetchedAt: null, achievements: null }), unplayed, now)).toBe(false)
    expect(achievementListDue(record({ fetchedAt: null, achievements: null }), played, now)).toBe(true)
    expect(achievementListDue(record(), played, now)).toBe(false)
    expect(achievementListDue(record(), { ...played, lastPlayedAt: new Date('2026-12-06T00:00:00Z') }, now)).toBe(true)
    expect(achievementListDue(record({ total: 3 }), played, now)).toBe(true)
    expect(achievementListDue(record(), played, new Date(now.getTime() + 30 * DAY))).toBe(true)
  })

  it('summarizes progress, the rarest one left and multiplayer ones only for multiplayer games', () => {
    expect(summarizeAchievements(record(), played, true)).toEqual({
      total: 2,
      unlocked: 1,
      private: false,
      perfect: false,
      percent: 50,
      rarestLeftPercent: 4.5,
      multiplayerLeft: 1,
      lastUnlockedAt: new Date('2026-12-01T00:00:00Z'),
    })
    expect(summarizeAchievements(record(), played, false)?.multiplayerLeft).toBe(0)
    expect(summarizeAchievements(record({ total: 0 }), played, false)).toBeNull()
    expect(summarizeAchievements(undefined, played, false)).toBeNull()
  })

  it('counts unplayed games as 0 and played but unfetched ones as unknown', () => {
    const unfetched = record({ fetchedAt: null, achievements: null })
    expect(summarizeAchievements(unfetched, unplayed, false)).toMatchObject({ unlocked: 0, percent: 0, perfect: false })
    expect(summarizeAchievements(unfetched, played, false)).toMatchObject({ unlocked: null, percent: null })
  })

  it('shows 100 only when every achievement is unlocked', () => {
    const almost = record({
      total: 200,
      achievements: Array.from({ length: 200 }, (_, i) => ({ id: `a${i}`, name: '', description: '', unlockedAt: i === 0 ? null : now, globalPercent: null })),
    })
    expect(summarizeAchievements(almost, played, false)).toMatchObject({ percent: 99, perfect: false })
    const all = record({ achievements: record().achievements?.map((a) => ({ ...a, unlockedAt: now })) ?? null })
    expect(summarizeAchievements(all, played, false)).toMatchObject({ percent: 100, perfect: true, rarestLeftPercent: null })
  })

  it('spots achievements that need other players', () => {
    for (const text of ['Win a ranked PvP match', 'Play 10 co-op missions', 'Finish a level with a friend', 'Top the leaderboard']) {
      expect(looksMultiplayer({ name: '', description: text }), text).toBe(true)
    }
    for (const text of ['Finish the tutorial', 'Befriend the merchant', 'Reach level 50']) {
      expect(looksMultiplayer({ name: '', description: text }), text).toBe(false)
    }
    expect(['Multi-player', 'Online PvP', 'Online Co-op', 'MMO'].every(isMultiplayerMode)).toBe(true)
    expect(isMultiplayerMode('Single-player')).toBe(false)
  })
})

describe('syncing achievements', () => {
  let http: FakeHttpClient
  let library: LibraryService
  let now: Date
  let listStatus: number
  let privateApp: number
  const clock: Clock = { now: () => now }

  beforeEach(async () => {
    now = new Date('2026-12-08T12:00:00Z')
    listStatus = 200
    privateApp = 0
    http = new FakeHttpClient().on((url) => {
      const appId = Number(url.searchParams.get('appid') ?? url.searchParams.get('gameid'))
      switch (url.pathname) {
        case '/IPlayerService/GetOwnedGames/v1/':
          return { status: 200, body: ownedGamesResponse }
        case '/IStoreBrowseService/GetItems/v1/':
          return { status: 200, body: { response: { store_items: [] } } }
        case '/IPlayerService/GetTopAchievementsForGames/v1/':
          return { status: 200, body: achievementTotalsResponse }
        case '/ISteamUserStats/GetPlayerAchievements/v1/':
          if (listStatus !== 200) return { status: listStatus, body: null }
          if (appId === privateApp) return { status: 403, body: privateGameResponse }
          if (appId === WARFRAME) return { status: 200, body: warframeAchievementsResponse }
          if (appId === PORTAL) return { status: 200, body: portalAchievementsResponse }
          return { status: 400, body: noStatsResponse }
        case '/ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2/':
          return appId === WARFRAME ? { status: 200, body: warframeGlobalResponse } : { status: 403, body: {} }
        default:
          return undefined
      }
    })
    library = createLibraryService({ api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }), storage: new MemoryStorage(), clock })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    http.requests.length = 0
  })

  const paths = () => http.requests.map((u) => `${u.pathname.split('/')[2] ?? ''} ${u.searchParams.get('appid') ?? u.searchParams.get('gameid') ?? ''}`.trim())

  it('checks totals, then fetches lists for played games only; shares only when something is left', async () => {
    const progress: [number, number][] = []
    const result = await library.syncAchievements({ onProgress: (done, total) => progress.push([done, total]) })
    expect(result).toEqual({ checked: 4, due: 2, fetched: 2, error: null })
    expect(paths().sort()).toEqual(['GetGlobalAchievementPercentagesForApp 230410', 'GetPlayerAchievements 230410', 'GetPlayerAchievements 400', 'GetTopAchievementsForGames'])
    expect(progress.at(0)).toEqual([0, 2])
    expect(progress.at(-1)).toEqual([2, 2])

    const entries = (await library.getLibrary())?.entries ?? []
    const of = (id: number) => entries.find((e) => e.game.appId === id)?.achievements
    expect(of(WARFRAME)).toMatchObject({ total: 3, unlocked: 1, percent: 33, rarestLeftPercent: 3.2, perfect: false })
    expect(of(PORTAL)).toMatchObject({ total: 2, unlocked: 2, perfect: true, lastUnlockedAt: new Date(1400000500 * 1000) })
    expect(of(ORI)).toMatchObject({ total: 5, unlocked: 0, percent: 0 })
    expect(of(999999)).toBeNull()
  })

  it('asks nothing again the same day, only totals the next day, and lists again after 30 days', async () => {
    await library.syncAchievements()
    http.requests.length = 0
    await expect(library.syncAchievements()).resolves.toMatchObject({ checked: 0, due: 0 })
    expect(http.requests).toHaveLength(0)

    now = new Date(now.getTime() + DAY)
    await expect(library.syncAchievements()).resolves.toMatchObject({ checked: 4, due: 0 })
    expect(paths()).toEqual(['GetTopAchievementsForGames'])

    http.requests.length = 0
    now = new Date(now.getTime() + 30 * DAY)
    await expect(library.syncAchievements()).resolves.toMatchObject({ due: 2, fetched: 2 })
  })

  it('keeps the totals and reports the error when a list fails', async () => {
    listStatus = 500
    const result = await library.syncAchievements()
    expect(result).toMatchObject({ checked: 4, fetched: 0 })
    expect(result.error).toContain('HTTP 500')
    expect(result.error).not.toContain(TEST_KEY)
    const ori = (await library.getLibrary())?.entries.find((e) => e.game.appId === ORI)
    expect(ori?.achievements).toMatchObject({ total: 5, unlocked: 0 })
  })

  it('records a game marked private and goes on with the others', async () => {
    privateApp = WARFRAME
    await expect(library.syncAchievements()).resolves.toMatchObject({ due: 2, fetched: 2, error: null })
    const entries = (await library.getLibrary())?.entries ?? []
    expect(entries.find((e) => e.game.appId === WARFRAME)?.achievements).toMatchObject({ private: true, unlocked: null, total: 3 })
    expect(entries.find((e) => e.game.appId === PORTAL)?.achievements).toMatchObject({ perfect: true })
    // Not asked again until it's played or the list ages out.
    http.requests.length = 0
    await expect(library.syncAchievements()).resolves.toMatchObject({ due: 0 })
  })

  it('lists one game with what is left first, easiest first', async () => {
    await library.syncAchievements()
    const detail = await library.getAchievements(WARFRAME)
    expect(detail?.achievements?.map((a) => a.id)).toEqual(['THE_END', 'RANKED_WIN', 'FIRST_STEPS'])
    // No store data, so nothing counts as multiplayer.
    expect(detail?.achievements?.some((a) => a.maybeMultiplayer)).toBe(false)
    await expect(library.getAchievements(999999)).resolves.toMatchObject({ summary: null })
    await expect(library.getAchievements(123)).resolves.toBeNull()
  })
})
