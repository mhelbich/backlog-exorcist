import { beforeEach, describe, expect, it } from 'vitest'
import {
  achievementListDue,
  createLibraryService,
  createSteamWebApi,
  isCounted,
  isMultiplayerMode,
  looksMultiplayer,
  mergeAchievements,
  parseAchievementSchema,
  parseAchievementTotals,
  parseUserAchievements,
  setName,
  summarizeAchievements,
  type AchievementRecord,
  type Clock,
  type LibraryService,
  type SteamId64,
} from '../src/index.ts'
import { FakeHttpClient, MemoryStorage } from '../src/testing/fakes.ts'
import {
  achievementTotalsResponse,
  noAchievementsResponse,
  noStatsResponse,
  nothingUnlockedPlayerResponse,
  nothingUnlockedUserResponse,
  portalSchemaResponse,
  portalUserResponse,
  privateGameResponse,
  warframeSchemaResponse,
  warframeUserResponse,
} from './fixtures/achievements.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const DAY = 24 * 60 * 60 * 1000
const steamId = TEST_STEAM_ID as SteamId64
const WARFRAME = 230410
const ORI = 1057090
const PORTAL = 400

/** Warframe's record as the sync builds it from the fixtures. */
function warframeRecord(over: Partial<AchievementRecord> = {}): AchievementRecord {
  const schema = parseAchievementSchema(warframeSchemaResponse)
  const user = parseUserAchievements(warframeUserResponse)
  if (schema === null || user === null) throw new Error('fixtures')
  const at = new Date('2026-12-05T00:00:00Z')
  return { total: 4, checkedAt: at, fetchedAt: at, fetchedTotal: 4, schemaHash: 1111, private: false, ...mergeAchievements(schema, user), ...over }
}

describe('achievement responses', () => {
  it('reads totals, with 0 for games that have none', () => {
    expect(parseAchievementTotals(achievementTotalsResponse)).toEqual(
      new Map([
        [WARFRAME, 4],
        [ORI, 5],
        [PORTAL, 2],
        [999999, 0],
      ]),
    )
    expect(() => parseAchievementTotals({ response: {} })).toThrow(expect.objectContaining({ kind: 'invalid-response' }) as Error)
  })

  it('reads the schema with sets, DLC, archived flags, shares and progress targets', () => {
    const schema = parseAchievementSchema(warframeSchemaResponse)
    expect(schema?.hash).toBe(1111)
    expect(schema?.sets).toEqual([
      { id: 0, name: '', dlcAppId: null, archived: false },
      { id: 1, name: 'The Expansion', dlcAppId: 2000001, archived: false },
    ])
    expect(schema?.achievements[2]).toEqual({
      id: 'THE_END',
      key: 1026,
      name: 'The End',
      description: 'Clear 100 missions',
      hidden: false,
      setId: 0,
      archived: false,
      globalPercent: 12,
      progressMax: 100,
    })
    expect(schema?.achievements.find((a) => a.id === 'OLD_EVENT')?.archived).toBe(true)
    expect(parseAchievementSchema(noAchievementsResponse)).toBeNull()
    const devOnly = { response: { ...warframeSchemaResponse.response, groups: [{ groupid: 0, developeronly: true }] } }
    expect(parseAchievementSchema(devOnly)?.sets[0]?.archived).toBe(true)
  })

  it("reads the user's unlocks, progress and set states", () => {
    const user = parseUserAchievements(warframeUserResponse)
    expect(user?.achievements).toEqual([
      { key: 1024, unlockedAt: new Date(1764000000 * 1000), progress: null },
      { key: 1026, unlockedAt: null, progress: 40 },
    ])
    expect(user?.sets).toEqual([
      { id: 0, achievable: true, completed: false },
      { id: 1, achievable: false, completed: false },
    ])
    expect(parseUserAchievements(nothingUnlockedUserResponse)).toMatchObject({ achievements: [], hash: 3333 })
    expect(parseUserAchievements(noAchievementsResponse)).toBeNull()
  })

  it('tells private games apart through the older call, without leaking the key', async () => {
    const http = new FakeHttpClient().on((url) => {
      const app = url.searchParams.get('appid')
      if (url.pathname.includes('GetPlayerAchievements') && app === '233860') return { status: 400, body: noStatsResponse }
      if (url.pathname.includes('GetPlayerAchievements') && app === '2139460') return { status: 403, body: privateGameResponse }
      if (url.pathname.includes('GetPlayerAchievements')) return { status: 403, body: null }
      return undefined
    })
    const api = createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) })
    await expect(api.getPlayerAchievements(steamId, 233860)).resolves.toEqual({ kind: 'none' })
    await expect(api.getPlayerAchievements(steamId, 2139460)).resolves.toEqual({ kind: 'private' })
    // A 403 without Steam's playerstats error is a rejected key.
    const error = await api.getPlayerAchievements(steamId, 1).catch((e: unknown) => e)
    expect(error).toMatchObject({ kind: 'unauthorized' })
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

  it('counts only achievable, not archived achievements', () => {
    const { achievements, sets } = warframeRecord()
    expect(achievements?.filter((a) => isCounted(a, sets)).map((a) => a.id)).toEqual(['FIRST_STEPS', 'RANKED_WIN', 'THE_END'])
    expect(setName({ name: '', dlcAppId: null })).toBe('Base game')
    expect(setName({ name: 'The Expansion', dlcAppId: 2000001 })).toBe('The Expansion')
  })

  it('joins progress counters and unlock times onto the schema', () => {
    const end = warframeRecord().achievements?.find((a) => a.id === 'THE_END')
    expect(end?.progress).toEqual({ current: 40, max: 100 })
    expect(warframeRecord().achievements?.find((a) => a.id === 'FIRST_STEPS')).toMatchObject({ unlockedAt: new Date(1764000000 * 1000), progress: null })
  })

  it('fetches a list again when played since, when the total changed, or once for records from before sets', () => {
    expect(achievementListDue(undefined, played, now)).toBe(false)
    expect(achievementListDue(warframeRecord({ fetchedAt: null, achievements: null }), unplayed, now)).toBe(false)
    expect(achievementListDue(warframeRecord({ fetchedAt: null, achievements: null }), played, now)).toBe(true)
    expect(achievementListDue(warframeRecord(), played, now)).toBe(false)
    expect(achievementListDue(warframeRecord(), { ...played, lastPlayedAt: new Date('2026-12-06T00:00:00Z') }, now)).toBe(true)
    expect(achievementListDue(warframeRecord({ total: 6 }), played, now)).toBe(true)
    expect(achievementListDue(warframeRecord({ schemaHash: null }), played, now)).toBe(true)
    expect(achievementListDue(warframeRecord(), played, new Date(now.getTime() + 30 * DAY))).toBe(true)
    // A private game waits like the others.
    expect(achievementListDue(warframeRecord({ private: true, achievements: null, schemaHash: null }), played, now)).toBe(false)
  })

  it('summarizes counted progress, sets, the rarest one left and multiplayer ones for multiplayer games', () => {
    expect(summarizeAchievements(warframeRecord(), played, true)).toEqual({
      total: 3,
      unlocked: 1,
      private: false,
      perfect: false,
      percent: 33,
      rarestLeftPercent: 3.2,
      multiplayerLeft: 1,
      notCounted: 2,
      sets: [
        { id: 0, name: 'Base game', dlc: false, total: 3, unlocked: 1, achievable: true, archived: false, completed: false },
        { id: 1, name: 'The Expansion', dlc: true, total: 1, unlocked: 0, achievable: false, archived: false, completed: false },
      ],
      lastUnlockedAt: new Date(1764000000 * 1000),
    })
    expect(summarizeAchievements(warframeRecord(), played, false)?.multiplayerLeft).toBe(0)
    expect(summarizeAchievements(warframeRecord({ total: 0 }), played, false)).toBeNull()
  })

  it('is perfect when every counted achievement is unlocked, whatever the DLC set says', () => {
    const record = warframeRecord()
    const done = record.achievements?.map((a) => (a.setId === 0 && !a.archived ? { ...a, unlockedAt: now } : a)) ?? null
    expect(summarizeAchievements({ ...record, achievements: done }, played, false)).toMatchObject({ perfect: true, percent: 100, unlocked: 3, total: 3 })
  })

  it('counts unplayed games as 0 and played but unfetched ones as unknown', () => {
    const unfetched = warframeRecord({ fetchedAt: null, achievements: null, sets: [] })
    expect(summarizeAchievements(unfetched, unplayed, false)).toMatchObject({ unlocked: 0, percent: 0, total: 4 })
    expect(summarizeAchievements(unfetched, played, false)).toMatchObject({ unlocked: null, percent: null })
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
  let storage: MemoryStorage
  let library: LibraryService
  let now: Date
  let userStatus: number
  let privateApp: number
  let nothingUnlocked: number
  let warframeHash: number
  let oriSchema: boolean
  const clock: Clock = { now: () => now }

  beforeEach(async () => {
    now = new Date('2026-12-08T12:00:00Z')
    userStatus = 200
    privateApp = 0
    nothingUnlocked = 0
    warframeHash = 1111
    oriSchema = false
    http = new FakeHttpClient().on((url) => {
      const appId = Number(url.searchParams.get('appid'))
      switch (url.pathname) {
        case '/IPlayerService/GetOwnedGames/v1/':
          return { status: 200, body: ownedGamesResponse }
        case '/IStoreBrowseService/GetItems/v1/':
          return { status: 200, body: { response: { store_items: [] } } }
        case '/IPlayerService/GetTopAchievementsForGames/v1/':
          return { status: 200, body: achievementTotalsResponse }
        case '/IPlayerService/GetUserAchievements/v1/':
          if (userStatus !== 200) return { status: userStatus, body: null }
          if (appId === privateApp || appId === nothingUnlocked) return { status: 200, body: nothingUnlockedUserResponse }
          if (appId === WARFRAME) return { status: 200, body: { response: { ...warframeUserResponse.response, schema_hash: warframeHash } } }
          if (appId === PORTAL) return { status: 200, body: portalUserResponse }
          return { status: 200, body: noAchievementsResponse }
        case '/IPlayerService/GetGameAchievements/v1/':
          if (appId === WARFRAME) return { status: 200, body: { response: { ...warframeSchemaResponse.response, schema_hash: warframeHash } } }
          if (appId === PORTAL || (appId === ORI && oriSchema)) return { status: 200, body: portalSchemaResponse }
          return { status: 200, body: noAchievementsResponse }
        case '/ISteamUserStats/GetPlayerAchievements/v1/':
          if (appId === privateApp) return { status: 403, body: privateGameResponse }
          return { status: 200, body: nothingUnlockedPlayerResponse }
        default:
          return undefined
      }
    })
    storage = new MemoryStorage()
    library = createLibraryService({ api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }), storage, clock })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    http.requests.length = 0
  })

  const paths = () => http.requests.map((u) => `${u.pathname.split('/')[2] ?? ''} ${u.searchParams.get('appid') ?? ''}`.trim())
  const entryOf = async (id: number) => (await library.getLibrary())?.entries.find((e) => e.game.appId === id)?.achievements

  it('checks totals, then the user side and the schema of played games only', async () => {
    const progress: [number, number][] = []
    const result = await library.syncAchievements({ onProgress: (done, total) => progress.push([done, total]) })
    expect(result).toEqual({ checked: 4, due: 2, fetched: 2, error: null })
    expect(paths().sort()).toEqual([
      'GetGameAchievements 230410',
      'GetGameAchievements 400',
      'GetTopAchievementsForGames',
      'GetUserAchievements 230410',
      'GetUserAchievements 400',
    ])
    expect(progress.at(0)).toEqual([0, 2])
    expect(progress.at(-1)).toEqual([2, 2])

    expect(await entryOf(WARFRAME)).toMatchObject({ total: 3, unlocked: 1, percent: 33, rarestLeftPercent: 3.2, notCounted: 2, perfect: false })
    expect(await entryOf(PORTAL)).toMatchObject({ total: 2, unlocked: 2, perfect: true, sets: [], lastUnlockedAt: new Date(1400000500 * 1000) })
    expect(await entryOf(ORI)).toMatchObject({ total: 5, unlocked: 0, percent: 0 })
    expect(await entryOf(999999)).toBeNull()
  })

  it('asks nothing again the same day, only totals the next day, and reuses an unchanged schema', async () => {
    await library.syncAchievements()
    http.requests.length = 0
    await expect(library.syncAchievements()).resolves.toMatchObject({ checked: 0, due: 0 })
    expect(http.requests).toHaveLength(0)

    now = new Date(now.getTime() + DAY)
    await expect(library.syncAchievements()).resolves.toMatchObject({ checked: 4, due: 0 })
    expect(paths()).toEqual(['GetTopAchievementsForGames'])

    http.requests.length = 0
    now = new Date(now.getTime() + 30 * DAY)
    warframeHash = 9999
    await expect(library.syncAchievements()).resolves.toMatchObject({ due: 2, fetched: 2 })
    // Portal's schema is unchanged; Warframe's hash changed, so its schema is fetched again.
    expect(paths().sort()).toEqual(['GetGameAchievements 230410', 'GetTopAchievementsForGames', 'GetUserAchievements 230410', 'GetUserAchievements 400'])
    expect(await entryOf(PORTAL)).toMatchObject({ perfect: true })
  })

  it('fetches records from before sets again once', async () => {
    const at = '2026-12-08T11:00:00.000Z'
    await storage.set(
      'achievements.v1',
      JSON.stringify({
        [PORTAL]: { total: 2, checkedAt: at, fetchedAt: at, private: false, achievements: [{ id: 'CAKE', name: 'Lie', description: '', unlockedAt: at, globalPercent: 60 }] },
      }),
    )
    expect(await entryOf(PORTAL)).toMatchObject({ total: 1, unlocked: 1 })
    await library.syncAchievements()
    expect(paths()).toContain('GetUserAchievements 400')
    expect(await entryOf(PORTAL)).toMatchObject({ total: 2, unlocked: 2, perfect: true })
  })

  it('marks a game private only when the older call refuses it, and goes on with the others', async () => {
    privateApp = WARFRAME
    nothingUnlocked = PORTAL
    await expect(library.syncAchievements()).resolves.toMatchObject({ due: 2, fetched: 2, error: null })
    expect(await entryOf(WARFRAME)).toMatchObject({ private: true, unlocked: null, total: 4 })
    // Nothing unlocked, but not private: a normal record with 0 unlocked.
    expect(await entryOf(PORTAL)).toMatchObject({ private: false, unlocked: 0, total: 2 })
    expect(paths().filter((p) => p.startsWith('GetPlayerAchievements')).sort()).toEqual(['GetPlayerAchievements 230410', 'GetPlayerAchievements 400'])
    http.requests.length = 0
    await expect(library.syncAchievements()).resolves.toMatchObject({ due: 0 })
  })

  it('keeps the totals and reports the error when a game fails', async () => {
    userStatus = 500
    const result = await library.syncAchievements()
    expect(result).toMatchObject({ checked: 4, fetched: 0 })
    expect(result.error).toContain('HTTP 500')
    expect(result.error).not.toContain(TEST_KEY)
    expect(await entryOf(ORI)).toMatchObject({ total: 5, unlocked: 0 })
  })

  it('groups one game by set: what is left first, easiest first, archived ones last', async () => {
    await library.syncAchievements()
    const detail = await library.getAchievements(WARFRAME)
    expect(detail?.groups?.map((g) => [g.name, g.counted, g.unlocked, g.total])).toEqual([
      ['Base game', true, 1, 3],
      ['The Expansion', false, 0, 1],
    ])
    expect(detail?.groups?.[0]?.achievements.map((a) => a.id)).toEqual(['THE_END', 'RANKED_WIN', 'FIRST_STEPS', 'OLD_EVENT'])
    expect(detail?.groups?.[0]?.achievements[0]?.progress).toEqual({ current: 40, max: 100 })
    // No store data, so nothing counts as multiplayer.
    expect(detail?.groups?.flatMap((g) => g.achievements).some((a) => a.maybeMultiplayer)).toBe(false)
    expect((await library.getAchievements(PORTAL))?.groups?.map((g) => g.name)).toEqual(['Base game'])
    await expect(library.getAchievements(999999)).resolves.toMatchObject({ summary: null })
    await expect(library.getAchievements(123)).resolves.toBeNull()
  })

  it('lists an unplayed game from its schema, all locked, looked up once per session and not stored', async () => {
    await library.syncAchievements()
    oriSchema = true
    http.requests.length = 0
    const detail = await library.getAchievements(ORI)
    expect(detail?.unplayed).toBe(true)
    const all = detail?.groups?.flatMap((g) => g.achievements) ?? []
    expect(all.length).toBeGreaterThan(0)
    expect(all.every((a) => a.unlockedAt === null)).toBe(true)
    await library.getAchievements(ORI)
    expect(paths()).toEqual(['GetGameAchievements 1057090'])
    // The background sync still leaves unplayed games alone.
    expect(await entryOf(ORI)).toMatchObject({ total: 5, unlocked: 0 })
  })
})
