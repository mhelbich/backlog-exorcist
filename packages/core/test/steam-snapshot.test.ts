import { beforeEach, describe, expect, it } from 'vitest'
import {
  accountIdOf,
  APP_TYPE,
  appKind,
  createLibraryService,
  createSteamWebApi,
  NoSteamClientError,
  type ClientApp,
  type LibraryService,
  type SteamId64,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, fixedClock, MemoryStorage } from '../src/testing/fakes.ts'
import { ownedGamesResponse, storeItemsResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const WARFRAME = 230410
const ORI = 1057090
const PORTAL = 400
const NAMELESS = 999999
const SERVER = 294420
/** In the store fixture, but not among the Web API's games. */
const PEAK = 3527290

function app(partial: Partial<ClientApp> & Pick<ClientApp, 'appId' | 'name'>): ClientApp {
  return {
    appType: APP_TYPE.game,
    parentAppId: null,
    inLibrary: true,
    playtimeMinutes: 0,
    lastPlayedAt: null,
    purchasedAt: null,
    reviewPercent: null,
    metacriticScore: null,
    sizeOnDisk: null,
    ownerAccountId: null,
    ...partial,
  }
}

describe('appKind', () => {
  it.each([
    [APP_TYPE.game, 'Portal', 'game'],
    [APP_TYPE.game, 'Battlerite Public Test', 'test-server'],
    [APP_TYPE.game, "Tom Clancy's Rainbow Six Siege - Test Server", 'test-server'],
    [APP_TYPE.game, 'Scripts of Doom', 'game'],
    [APP_TYPE.beta, 'Deadzone Rogue 2 Playtest', 'playtest'],
    [APP_TYPE.tool, 'Alien Swarm - SDK', 'tool'],
    [APP_TYPE.demo, 'Some Demo', 'demo'],
    [APP_TYPE.soundtrack, 'Some Soundtrack', 'soundtrack'],
    [APP_TYPE.shortcut, 'Soulframe', 'shortcut'],
    [APP_TYPE.application, 'Wallpaper Engine', 'application'],
    [12345, 'Odd', 'other'],
  ] as const)('type %i "%s" is %s', (appType, name, kind) => {
    expect(appKind({ appType, name })).toBe(kind)
  })
})

describe('reading from Steam', () => {
  let storage: MemoryStorage
  let bridge: FakeSteamClientBridge
  let library: LibraryService
  let http: FakeHttpClient
  let storeStatus: number

  /** The app IDs of every store lookup so far, one array per request. */
  const storeLookups = () =>
    http.requests
      .filter((url) => url.pathname === '/IStoreBrowseService/GetItems/v1/')
      .map((url) => (JSON.parse(url.searchParams.get('input_json') ?? '{}') as { ids: { appid: number }[] }).ids.map((id) => id.appid))

  beforeEach(async () => {
    storeStatus = 200
    http = new FakeHttpClient().on((url) => {
      if (url.pathname === '/IPlayerService/GetOwnedGames/v1/') return { status: 200, body: ownedGamesResponse }
      if (url.pathname === '/IStoreBrowseService/GetItems/v1/') return { status: storeStatus, body: storeItemsResponse }
      return undefined
    })
    storage = new MemoryStorage()
    bridge = new FakeSteamClientBridge()
    library = createLibraryService({
      api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }),
      storage,
      bridge,
      clock: fixedClock('2026-12-05T12:00:00Z'),
    })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()

    bridge.apps = [
      app({ appId: WARFRAME, name: 'Warframe', purchasedAt: 1_600_000_000, reviewPercent: 88, metacriticScore: 71 }),
      app({ appId: ORI, name: 'Ori and the Will of the Wisps' }),
      app({ appId: PORTAL, name: 'Portal' }),
      app({ appId: SERVER, name: '7 Days to Die Dedicated Server', appType: APP_TYPE.tool, parentAppId: 251570 }),
    ]
    // An ended playtest: the client knows it, but only when asked by ID.
    bridge.unlisted = [app({ appId: NAMELESS, name: 'Some Playtest', appType: APP_TYPE.beta, inLibrary: false, parentAppId: 42 })]
    bridge.hidden.add(ORI)
    bridge.collections = [
      { id: 'favorite', name: 'Favorites', dynamic: false, editable: true, appIds: [WARFRAME] },
      { id: 'uc-coop', name: 'Coop', dynamic: true, editable: true, appIds: [WARFRAME, PORTAL] },
      { id: 'uncategorized', name: 'Uncategorized', dynamic: false, editable: false, appIds: [ORI] },
      { id: 'type-music', name: 'Soundtracks', dynamic: false, editable: false, appIds: [] },
    ]
  })

  it('stores the client state, asking for the Web API games by ID', async () => {
    await expect(library.readFromSteam()).resolves.toMatchObject({ apps: 5, hidden: 1, collections: 4 })
    const view = await library.getLibrary()
    expect(view?.steamReadAt).toEqual(new Date('2026-12-05T12:00:00Z'))
  })

  it('shows hidden status, collections and kind per game', async () => {
    await library.readFromSteam()
    const view = await library.getLibrary()
    const entry = (id: number) => view?.entries.find((e) => e.game.appId === id)

    expect(entry(WARFRAME)?.steam).toEqual({
      kind: 'game',
      inLibrary: true,
      hidden: false,
      collections: ['Favorites', 'Coop'],
      parentAppId: null,
      purchasedAt: new Date(1_600_000_000 * 1000),
      reviewPercent: 88,
      metacriticScore: 71,
      clientOnly: false,
      sharedBy: null,
    })
    expect(entry(ORI)?.steam).toMatchObject({ hidden: true, collections: [] })
  })

  it('keeps ended playtests and tools out of triage, and adds apps only the client knows', async () => {
    await library.readFromSteam()
    const view = await library.getLibrary()
    const entry = (id: number) => view?.entries.find((e) => e.game.appId === id)

    expect(entry(NAMELESS)).toMatchObject({ triage: false, steam: { kind: 'playtest', inLibrary: false, parentAppId: 42 } })
    expect(entry(SERVER)).toMatchObject({ triage: false, steam: { kind: 'tool', clientOnly: true } })
    expect(entry(SERVER)?.game.name).toBe('7 Days to Die Dedicated Server')
    expect(entry(WARFRAME)?.triage).toBe(true)
    // The summary counts triage entries only: Warframe, Ori, Portal.
    expect(view?.summary.total).toBe(3)
    expect(view?.entries).toHaveLength(5)
  })

  it('marks games borrowed through Family Sharing and triages them like free licenses only the client lists', async () => {
    const own = accountIdOf(TEST_STEAM_ID as SteamId64)
    bridge.apps.push(
      app({ appId: 1942280, name: 'Brotato', ownerAccountId: 191748519 }),
      app({ appId: 714010, name: 'Aimlabs', ownerAccountId: own }),
    )
    await library.readFromSteam()
    const view = await library.getLibrary()
    const entry = (id: number) => view?.entries.find((e) => e.game.appId === id)

    expect(entry(1942280)).toMatchObject({ triage: true, steam: { kind: 'game', sharedBy: 191748519, clientOnly: true } })
    expect(entry(714010)).toMatchObject({ triage: true, steam: { sharedBy: null, clientOnly: true } })
  })

  describe('images of apps only the client lists', () => {
    const headerOf = async (appId: number) =>
      (await library.getLibrary())?.entries.find((e) => e.game.appId === appId)?.images.header

    beforeEach(async () => {
      // The fixture's store answer always includes PEAK, so the setup's refresh stored its images: start without.
      await storage.delete('library.images.v1')
      // Borrowed through Family Sharing: the Web API's refresh doesn't know it.
      bridge.apps.push(app({ appId: PEAK, name: 'PEAK', ownerAccountId: 191748519 }))
    })

    it('looks them up in the store after a read, once', async () => {
      const before = storeLookups().length
      const result = await library.readFromSteam()

      expect(result.imagesResolved).toBe(2) // the fixture always answers for PEAK and Portal
      expect(storeLookups().slice(before)).toEqual([[SERVER, PEAK]])
      expect(await headerOf(PEAK)).toContain('store_item_assets/steam/apps/3527290/')

      // The next read asks only for what still has no images (the server isn't in the store).
      await library.readFromSteam()
      expect(storeLookups().at(-1)).toEqual([SERVER])
    })

    it('includes them when a refresh looks up images', async () => {
      storeStatus = 500
      await expect(library.readFromSteam()).resolves.toMatchObject({ imagesResolved: null })
      expect(await headerOf(PEAK)).toBe('https://cdn.cloudflare.steamstatic.com/steam/apps/3527290/header.jpg')

      storeStatus = 200
      await library.refresh()
      expect(storeLookups().at(-1)).toEqual(expect.arrayContaining([PEAK, SERVER, WARFRAME]))
      expect(await headerOf(PEAK)).toContain('store_item_assets')
    })
  })

  it('treats everything as triage before the first read', async () => {
    const view = await library.getLibrary()
    expect(view?.steamReadAt).toBeNull()
    expect(view?.entries.every((e) => e.steam === null && e.triage)).toBe(true)
    expect(view?.summary.total).toBe(4)
  })

  it('ignores a corrupt stored snapshot', async () => {
    await storage.set('steam.client.v1', '{"readAt": 5}')
    expect((await library.getLibrary())?.steamReadAt).toBeNull()
  })

  it('needs a bridge to read from Steam', async () => {
    const withoutBridge = createLibraryService({ api: createSteamWebApi({ http: new FakeHttpClient(), apiKey: 'transport' }), storage })
    await expect(withoutBridge.readFromSteam()).rejects.toBeInstanceOf(NoSteamClientError)
  })
})
