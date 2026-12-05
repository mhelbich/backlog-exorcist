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
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const WARFRAME = 230410
const ORI = 1057090
const PORTAL = 400
const NAMELESS = 999999
const SERVER = 294420

function app(partial: Partial<ClientApp> & Pick<ClientApp, 'appId' | 'name'>): ClientApp {
  return {
    appType: APP_TYPE.game,
    parentAppId: null,
    inLibrary: true,
    playtimeMinutes: 0,
    lastPlayedAt: null,
    purchasedAt: null,
    reviewPercent: null,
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

  beforeEach(async () => {
    const http = new FakeHttpClient().on((url) =>
      url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined,
    )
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
      app({ appId: WARFRAME, name: 'Warframe', purchasedAt: 1_600_000_000, reviewPercent: 88 }),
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
