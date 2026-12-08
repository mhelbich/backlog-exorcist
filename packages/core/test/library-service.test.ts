import { beforeEach, describe, expect, it } from 'vitest'
import {
  createLibraryService,
  createSteamWebApi,
  InvalidProfileInputError,
  NoProfileError,
  ProfileNotFoundError,
  type LibraryService,
} from '../src/index.ts'
import { FakeHttpClient, fixedClock, MemoryStorage } from '../src/testing/fakes.ts'
import {
  ownedGamesResponse,
  storeItemsResponse,
  TEST_KEY,
  TEST_STEAM_ID,
  vanityFound,
  vanityNotFound,
} from './fixtures/steam.ts'

describe('library service', () => {
  let http: FakeHttpClient
  let storage: MemoryStorage
  let service: LibraryService
  let storeStatus: number

  beforeEach(() => {
    http = new FakeHttpClient().on((url) => {
      if (url.pathname === '/ISteamUser/ResolveVanityURL/v1/') {
        return { status: 200, body: url.searchParams.get('vanityurl') === 'BacklogHero' ? vanityFound : vanityNotFound }
      }
      if (url.pathname === '/IPlayerService/GetOwnedGames/v1/') return { status: 200, body: ownedGamesResponse }
      if (url.pathname === '/IStoreBrowseService/GetItems/v1/') return { status: storeStatus, body: storeItemsResponse }
      return undefined
    })
    storage = new MemoryStorage()
    storeStatus = 200
    service = createLibraryService({
      api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }),
      storage,
      clock: fixedClock('2026-12-05T12:00:00Z'),
    })
  })

  describe('connectProfile', () => {
    it('resolves a custom URL and remembers the SteamID', async () => {
      await expect(service.connectProfile('https://steamcommunity.com/id/BacklogHero/')).resolves.toBe(TEST_STEAM_ID)
      await expect(service.getSteamId()).resolves.toBe(TEST_STEAM_ID)
    })

    it('takes a SteamID64 without calling Steam', async () => {
      await service.connectProfile(TEST_STEAM_ID)
      expect(http.requests).toHaveLength(0)
    })

    it('reports unknown custom URLs and invalid input', async () => {
      await expect(service.connectProfile('nobody-here')).rejects.toBeInstanceOf(ProfileNotFoundError)
      await expect(service.connectProfile('https://example.com')).rejects.toBeInstanceOf(InvalidProfileInputError)
      await expect(service.getSteamId()).resolves.toBeNull()
    })
  })

  it('cannot refresh before a profile is connected', async () => {
    await expect(service.refresh()).rejects.toBeInstanceOf(NoProfileError)
  })

  it('has no library before the first refresh', async () => {
    await expect(service.getLibrary()).resolves.toBeNull()
  })

  it('refreshes, stores and summarizes the library', async () => {
    await service.connectProfile(TEST_STEAM_ID)
    await service.refresh()

    const view = await service.getLibrary()
    expect(view?.fetchedAt).toEqual(new Date('2026-12-05T12:00:00Z'))
    expect(view?.entries.map((e) => [e.game.appId, e.bucket])).toEqual([
      [230410, 'played'],
      [1057090, 'never'],
      [400, 'under-1h'],
      [999999, 'never'],
    ])
    expect(view?.summary).toEqual({
      total: 4,
      totalPlaytimeMinutes: 254640 + 42,
      byBucket: { never: 2, 'under-1h': 1, played: 1 },
      byMark: { keep: 0, junk: 0, unmarked: 4 },
    })
  })

  it('round-trips dates through storage', async () => {
    await service.connectProfile(TEST_STEAM_ID)
    await service.refresh()
    const view = await service.getLibrary()
    const warframe = view?.entries.find((e) => e.game.appId === 230410)
    expect(warframe?.game.lastPlayedAt).toEqual(new Date(1764800000 * 1000))
  })

  it('sets, changes and clears marks in bulk, and keeps them across refreshes', async () => {
    await service.connectProfile(TEST_STEAM_ID)
    await service.refresh()

    await service.setMark([999999, 400], 'junk')
    await service.setMark([1057090], 'keep')
    await service.setMark([400], 'keep')
    await service.refresh()

    let view = await service.getLibrary()
    const markOf = (appId: number) => view?.entries.find((e) => e.game.appId === appId)?.mark
    expect(markOf(999999)).toBe('junk')
    expect(markOf(400)).toBe('keep')
    expect(markOf(1057090)).toBe('keep')
    expect(view?.summary.byMark).toEqual({ keep: 2, junk: 1, unmarked: 1 })

    await service.setMark([999999], null)
    view = await service.getLibrary()
    expect(markOf(999999)).toBeNull()
  })

  it('drops stored marks that are play statuses now (ADR 0017)', async () => {
    await service.connectProfile(TEST_STEAM_ID)
    await service.refresh()
    await storage.set('library.marks.v1', JSON.stringify({ 230410: 'completed', 1057090: 'play-next', 400: 'keep' }))
    const view = await service.getLibrary()
    const markOf = (appId: number) => view?.entries.find((e) => e.game.appId === appId)?.mark
    expect([markOf(230410), markOf(1057090), markOf(400)]).toEqual([null, null, 'keep'])
  })

  it('treats corrupt storage as empty instead of crashing', async () => {
    await storage.set('library.snapshot.v1', '{not json')
    await storage.set('library.marks.v1', '{"400":"maybe","abc":"junk"}')
    await expect(service.getLibrary()).resolves.toBeNull()
  })

  it('reset forgets everything', async () => {
    await service.connectProfile(TEST_STEAM_ID)
    await service.refresh()
    await service.setMark([400], 'junk')
    await service.reset()
    expect(storage.data.size).toBe(0)
  })

  describe('images', () => {
    const headerOf = async (appId: number) =>
      (await service.getLibrary())?.entries.find((e) => e.game.appId === appId)?.images.header

    it('uses store URLs where known and the legacy pattern otherwise', async () => {
      await service.connectProfile(TEST_STEAM_ID)
      const result = await service.refresh()

      expect(result.imagesResolved).toBe(2) // 400 and PEAK; PEAK isn't owned in the fixture, which is fine
      expect(await headerOf(400)).toBe('https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/400/header.jpg?t=1')
      expect(await headerOf(230410)).toBe('https://cdn.cloudflare.steamstatic.com/steam/apps/230410/header.jpg')
    })

    it('keeps the refresh and the previous image URLs when the lookup fails', async () => {
      await service.connectProfile(TEST_STEAM_ID)
      await service.refresh()
      storeStatus = 500

      const result = await service.refresh()
      expect(result.imagesResolved).toBeNull()
      expect(result.snapshot.games).toHaveLength(4)
      expect(await headerOf(400)).toContain('store_item_assets')
    })
  })
})

