import { describe, expect, it } from 'vitest'
import {
  createSteamWebApi,
  parseOwnedGames,
  parseStoreImages,
  STORE_ITEMS_BATCH,
  SteamApiError,
  type SteamId64,
} from '../src/index.ts'
import { FakeHttpClient } from '../src/testing/fakes.ts'
import {
  ownedGamesResponse,
  privateProfileResponse,
  storeItemsResponse,
  TEST_KEY,
  TEST_STEAM_ID,
  vanityFound,
  vanityNotFound,
} from './fixtures/steam.ts'

const steamId = TEST_STEAM_ID as SteamId64

function api(http: FakeHttpClient, key = TEST_KEY) {
  return createSteamWebApi({ http, apiKey: () => Promise.resolve(key) })
}

async function caught(promise: Promise<unknown>): Promise<SteamApiError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof SteamApiError) return error
    throw error
  }
  throw new Error('expected a SteamApiError')
}

describe('parseOwnedGames', () => {
  it('maps Steam fields to OwnedGame', () => {
    const games = parseOwnedGames(ownedGamesResponse)
    expect(games).toHaveLength(4)
    expect(games[0]).toEqual({
      appId: 230410,
      name: 'Warframe',
      playtimeMinutes: 254640,
      playtimeTwoWeeksMinutes: 300,
      lastPlayedAt: new Date(1764800000 * 1000),
      iconHash: '6e2d6ac39ab1b6be2e2aa4d1e1e0d8f2ab3c2f1a',
    })
  })

  it('treats rtime 0 as never played, empty icon as none, missing name as placeholder', () => {
    const [, ori, portal, nameless] = parseOwnedGames(ownedGamesResponse)
    expect(ori?.lastPlayedAt).toBeNull()
    expect(portal?.iconHash).toBeNull()
    expect(nameless?.name).toBe('App 999999')
  })

  it('reports a private profile when Steam omits the games list', () => {
    expect(() => parseOwnedGames(privateProfileResponse)).toThrow(
      expect.objectContaining({ kind: 'private-profile' }) as Error,
    )
  })

  it('rejects malformed bodies', () => {
    expect(() => parseOwnedGames({})).toThrow(expect.objectContaining({ kind: 'invalid-response' }) as Error)
    expect(() => parseOwnedGames({ response: { games: [{ appid: 'x' }] } })).toThrow(
      expect.objectContaining({ kind: 'invalid-response' }) as Error,
    )
  })
})

describe('createSteamWebApi', () => {
  it('calls GetOwnedGames with the key, id and appinfo flags', async () => {
    const http = new FakeHttpClient().on((url) =>
      url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined,
    )
    const games = await api(http).getOwnedGames(steamId)

    expect(games).toHaveLength(4)
    const [request] = http.requests
    expect(request?.searchParams.get('key')).toBe(TEST_KEY)
    expect(request?.searchParams.get('steamid')).toBe(TEST_STEAM_ID)
    expect(request?.searchParams.get('include_appinfo')).toBe('1')
    expect(request?.searchParams.get('include_played_free_games')).toBe('1')
  })

  it('resolves a vanity URL, or returns null on "No match"', async () => {
    const http = new FakeHttpClient().on((url) => {
      if (url.pathname !== '/ISteamUser/ResolveVanityURL/v1/') return undefined
      return { status: 200, body: url.searchParams.get('vanityurl') === 'known' ? vanityFound : vanityNotFound }
    })
    await expect(api(http).resolveVanityUrl('known')).resolves.toBe(TEST_STEAM_ID)
    await expect(api(http).resolveVanityUrl('unknown')).resolves.toBeNull()
  })

  it.each([
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [429, 'rate-limited'],
    [500, 'http'],
  ] as const)('maps HTTP %i to %s', async (status, kind) => {
    const http = new FakeHttpClient().on(() => ({ status, body: null }))
    const error = await caught(api(http).getOwnedGames(steamId))
    expect(error.kind).toBe(kind)
  })

  it('never leaks the API key in error messages', async () => {
    const failing = new FakeHttpClient().on((url) => {
      throw new Error(`fetch failed for ${url.toString()}`)
    })
    const network = await caught(api(failing).getOwnedGames(steamId))
    const status = await caught(api(new FakeHttpClient().on(() => ({ status: 500, body: null }))).getOwnedGames(steamId))

    for (const error of [network, status]) {
      expect(error.message).not.toContain(TEST_KEY)
      expect(error.cause).toBeUndefined()
      expect(JSON.stringify(error)).not.toContain(TEST_KEY)
    }
  })

  it('leaves the key to the transport when asked to', async () => {
    const http = new FakeHttpClient().on(() => ({ status: 200, body: ownedGamesResponse }))
    await createSteamWebApi({ http, apiKey: 'transport' }).getOwnedGames(steamId)
    expect(http.requests[0]?.searchParams.has('key')).toBe(false)
  })

  it('refuses to call Steam without a key', async () => {
    const http = new FakeHttpClient()
    const error = await caught(api(http, '  ').getOwnedGames(steamId))
    expect(error.kind).toBe('unauthorized')
    expect(http.requests).toHaveLength(0)
  })
})

describe('parseStoreImages', () => {
  it('builds hashed store URLs from asset_url_format', () => {
    const images = parseStoreImages(storeItemsResponse)
    expect(images.get(3527290)).toEqual({
      header:
        'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3527290/31bac6b2eccf09b368f5e95ce510bae2baf3cfcd/header.jpg?t=1792684718',
      capsule:
        'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3527290/480bd879ac737921bfa2529a6fea15961267ad21/library_600x900.jpg?t=1792684718',
      hero: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3527290/b71bcf668c1411086681df7ad5f23930f85eecfe/library_hero.jpg?t=1792684718',
    })
    expect(images.get(400)).toMatchObject({ capsule: null, hero: null })
    expect(images.has(999999)).toBe(false)
  })

  it('ignores items with unusable asset data', () => {
    const images = parseStoreImages({
      response: {
        store_items: [
          { appid: 1, assets: { asset_url_format: 'steam/apps/1/x', header: 'header.jpg' } },
          { appid: 2, assets: { asset_url_format: 'steam/apps/2/${FILENAME}', header: 'a b/<script>.jpg' } },
          { appid: 3, assets: { asset_url_format: 'steam/apps/3/${FILENAME}' } },
        ],
      },
    })
    expect(images.size).toBe(0)
  })

  it('rejects bodies without store_items', () => {
    expect(() => parseStoreImages({ response: {} })).toThrow(expect.objectContaining({ kind: 'invalid-response' }) as Error)
  })
})

describe('getStoreImages', () => {
  it(`asks the store in batches of ${STORE_ITEMS_BATCH}`, async () => {
    const http = new FakeHttpClient().on((url) =>
      url.pathname === '/IStoreBrowseService/GetItems/v1/' ? { status: 200, body: { response: { store_items: [] } } } : undefined,
    )
    const appIds = Array.from({ length: STORE_ITEMS_BATCH * 2 + 3 }, (_, i) => i + 1)
    await api(http).getStoreImages(appIds)

    const batches = http.requests.map((request) => {
      const input = JSON.parse(request.searchParams.get('input_json') ?? '{}') as {
        ids: { appid: number }[]
        data_request: { include_assets: boolean }
      }
      expect(input.data_request.include_assets).toBe(true)
      return input.ids.map((id) => id.appid)
    })
    expect(batches.map((b) => b.length)).toEqual([STORE_ITEMS_BATCH, STORE_ITEMS_BATCH, 3])
    expect(batches.flat()).toEqual(appIds)
  })

  it('makes no request for an empty list', async () => {
    const http = new FakeHttpClient()
    await expect(api(http).getStoreImages([])).resolves.toEqual(new Map())
    expect(http.requests).toHaveLength(0)
  })
})

