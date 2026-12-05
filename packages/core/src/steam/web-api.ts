import { isSteamId64, type OwnedGame } from '../domain/game.ts'
import type { HttpClient, HttpResponse, SteamWebApi } from '../ports.ts'

export type SteamApiErrorKind =
  /** 401/403: the key is wrong or revoked. */
  | 'unauthorized'
  /** The profile's game details are private, so Steam returns no games. */
  | 'private-profile'
  /** 429: too many requests. */
  | 'rate-limited'
  /** Any other non-2xx status or a network failure. */
  | 'http'
  /** 2xx, but the body was not what Steam documents. */
  | 'invalid-response'

/**
 * Error messages never contain the request URL, because the URL carries the API key.
 */
export class SteamApiError extends Error {
  override readonly name = 'SteamApiError'
  readonly kind: SteamApiErrorKind
  readonly status: number | undefined

  constructor(kind: SteamApiErrorKind, message: string, status?: number) {
    super(message)
    this.kind = kind
    this.status = status
  }
}

const BASE = 'https://api.steampowered.com'

export interface SteamWebApiOptions {
  readonly http: HttpClient
  /**
   * Either a loader, read at call time so the key is never stored in core state, or
   * `'transport'` when the HttpClient adds the key itself and JS never sees it (desktop, ADR 0007).
   */
  readonly apiKey: (() => Promise<string>) | 'transport'
  readonly baseUrl?: string
}

export function createSteamWebApi({ http, apiKey, baseUrl = BASE }: SteamWebApiOptions): SteamWebApi {
  async function call(path: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(path, baseUrl)
    if (apiKey !== 'transport') {
      const key = await apiKey()
      if (key.trim() === '') throw new SteamApiError('unauthorized', 'No Steam Web API key is configured.')
      url.searchParams.set('key', key)
    }
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)

    let res: HttpResponse
    try {
      res = await http.get(url.toString())
    } catch {
      // Deliberately dropping the original error: some fetch errors echo the URL, which carries the key.
      throw new SteamApiError('http', `Network error calling ${path}.`)
    }
    return unwrap(path, res)
  }

  return {
    async resolveVanityUrl(vanity) {
      const body = await call('/ISteamUser/ResolveVanityURL/v1/', { vanityurl: vanity })
      const response = field(body, 'response')
      const success = field(response, 'success')
      if (success === 1) {
        const steamId = field(response, 'steamid')
        if (typeof steamId === 'string' && isSteamId64(steamId)) return steamId
        throw invalid('ResolveVanityURL', 'steamid missing or malformed')
      }
      if (success === 42) return null // "No match"
      throw invalid('ResolveVanityURL', `unexpected success code ${String(success)}`)
    },

    async getOwnedGames(steamId) {
      const body = await call('/IPlayerService/GetOwnedGames/v1/', {
        steamid: steamId,
        include_appinfo: '1',
        include_played_free_games: '1',
      })
      return parseOwnedGames(body)
    },
  }
}

function unwrap(path: string, res: HttpResponse): unknown {
  if (res.status === 401 || res.status === 403) {
    throw new SteamApiError('unauthorized', 'Steam rejected the API key (check it in settings).', res.status)
  }
  if (res.status === 429) throw new SteamApiError('rate-limited', 'Steam is rate limiting requests; try again later.', 429)
  if (res.status < 200 || res.status >= 300) {
    throw new SteamApiError('http', `Steam returned HTTP ${res.status} for ${path}.`, res.status)
  }
  return res.body
}

/** Exported for tests with recorded responses. */
export function parseOwnedGames(body: unknown): OwnedGame[] {
  const response = field(body, 'response')
  if (response === null || typeof response !== 'object') throw invalid('GetOwnedGames', 'missing response object')

  const games = field(response, 'games')
  // A private "game details" setting yields `{"response":{}}` with HTTP 200.
  if (games === undefined) {
    throw new SteamApiError(
      'private-profile',
      'Steam returned no games. Set "Game details" to Public in your Steam privacy settings.',
    )
  }
  if (!Array.isArray(games)) throw invalid('GetOwnedGames', 'games is not an array')
  return games.map((raw, index) => parseGame(raw, index))
}

function parseGame(raw: unknown, index: number): OwnedGame {
  const appId = field(raw, 'appid')
  if (typeof appId !== 'number' || !Number.isInteger(appId)) throw invalid('GetOwnedGames', `games[${index}].appid`)
  const name = field(raw, 'name')
  const icon = field(raw, 'img_icon_url')
  const lastPlayed = numberOr(field(raw, 'rtime_last_played'), 0)
  return {
    appId,
    name: typeof name === 'string' && name !== '' ? name : `App ${appId}`,
    playtimeMinutes: numberOr(field(raw, 'playtime_forever'), 0),
    playtimeTwoWeeksMinutes: numberOr(field(raw, 'playtime_2weeks'), 0),
    lastPlayedAt: lastPlayed > 0 ? new Date(lastPlayed * 1000) : null,
    iconHash: typeof icon === 'string' && icon !== '' ? icon : null,
  }
}

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function invalid(endpoint: string, detail: string): SteamApiError {
  return new SteamApiError('invalid-response', `Unexpected ${endpoint} response: ${detail}.`)
}
