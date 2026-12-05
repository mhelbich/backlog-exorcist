import { describe, expect, it } from 'vitest'
import { createSteamWebApi, parseOwnedGames, SteamApiError, type SteamId64 } from '../src/index.ts'
import { FakeHttpClient } from '../src/testing/fakes.ts'
import {
  ownedGamesResponse,
  privateProfileResponse,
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
