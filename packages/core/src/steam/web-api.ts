import { isSteamId64, type GameImageUrls, type OwnedGame } from '../domain/game.ts'
import type { AchievementSchema, PlayerAchievement, SchemaAchievement, UserAchievements } from '../domain/achievements.ts'
import { DEFAULT_STORE_COUNTRY, isCountryCode, STORE_TAG_COUNT, type StoreCategory, type StoreDetails, type StoreMedia, type StorePrice, type StoreReview, type StoreTag } from '../domain/store.ts'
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
const STORE_ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/'
/** Trailer videos live on their own CDN; the webview CSP allows it as a media source. */
const TRAILER_VIDEOS = 'https://video.akamai.steamstatic.com/store_trailers/'
/** App IDs per IStoreBrowseService/GetItems request; keeps the URL well under common length limits. */
export const STORE_ITEMS_BATCH = 50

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
    return unwrap(path, await callRaw(path, params))
  }

  /** The answer with its status, for endpoints whose error statuses carry meaning in the body. */
  async function callRaw(path: string, params: Record<string, string>): Promise<HttpResponse> {
    const url = new URL(path, baseUrl)
    if (apiKey !== 'transport') {
      const key = await apiKey()
      if (key.trim() === '') throw new SteamApiError('unauthorized', 'No Steam Web API key is configured.')
      url.searchParams.set('key', key)
    }
    for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value)

    try {
      return await http.get(url.toString())
    } catch {
      // Deliberately dropping the original error: some fetch errors echo the URL, which carries the key.
      throw new SteamApiError('http', `Network error calling ${path}.`)
    }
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

    async getStoreImages(appIds) {
      const images = new Map<number, GameImageUrls>()
      for (let start = 0; start < appIds.length; start += STORE_ITEMS_BATCH) {
        const batch = appIds.slice(start, start + STORE_ITEMS_BATCH)
        const body = await call('/IStoreBrowseService/GetItems/v1/', {
          input_json: JSON.stringify({
            ids: batch.map((appid) => ({ appid })),
            context: { language: 'english', country_code: 'US' },
            data_request: { include_assets: true },
          }),
        })
        for (const [appId, urls] of parseStoreImages(body)) images.set(appId, urls)
      }
      return images
    },

    async getStoreDetails(appIds, wanted) {
      const country = isCountryCode(wanted) ? wanted : DEFAULT_STORE_COUNTRY
      const details = new Map<number, StoreDetails | null>()
      for (let start = 0; start < appIds.length; start += STORE_ITEMS_BATCH) {
        const batch = appIds.slice(start, start + STORE_ITEMS_BATCH)
        const body = await call('/IStoreBrowseService/GetItems/v1/', {
          input_json: JSON.stringify({
            ids: batch.map((appid) => ({ appid })),
            context: { language: 'english', country_code: country },
            data_request: { include_tag_count: STORE_TAG_COUNT, include_basic_info: true, include_reviews: true, include_release: true },
          }),
        })
        for (const [appId, value] of parseStoreDetails(body, country)) details.set(appId, value)
        // Blocked in this country but sold elsewhere: tags and reviews from the US store, no price.
        const blocked = country === DEFAULT_STORE_COUNTRY ? [] : parseRegionBlocked(body)
        if (blocked.length > 0) {
          const elsewhere = await call('/IStoreBrowseService/GetItems/v1/', {
            input_json: JSON.stringify({
              ids: blocked.map((appid) => ({ appid })),
              context: { language: 'english', country_code: DEFAULT_STORE_COUNTRY },
              data_request: { include_tag_count: STORE_TAG_COUNT, include_basic_info: true, include_reviews: true, include_release: true },
            }),
          })
          for (const [appId, value] of parseStoreDetails(elsewhere, DEFAULT_STORE_COUNTRY)) {
            if (value !== null) details.set(appId, { ...value, price: null, regionBlocked: true })
          }
        }
      }
      return details
    },


    async getStoreMedia(appId) {
      // US: a game blocked in the store country still has its pictures there.
      const body = await call('/IStoreBrowseService/GetItems/v1/', {
        input_json: JSON.stringify({
          ids: [{ appid: appId }],
          context: { language: 'english', country_code: DEFAULT_STORE_COUNTRY },
          data_request: { include_screenshots: true, include_trailers: true },
        }),
      })
      return parseStoreMedia(body)
    },
    async getStoreNames() {
      const [tagList, categoryList] = await Promise.all([
        call('/IStoreService/GetTagList/v1/', { language: 'english' }),
        call('/IStoreBrowseService/GetStoreCategories/v1/', { language: 'english' }),
      ])
      return { tags: parseTagList(tagList), categories: parseStoreCategories(categoryList) }
    },

    async getAchievementTotals(steamId, appIds) {
      const totals = new Map<number, number>()
      for (let start = 0; start < appIds.length; start += ACHIEVEMENT_TOTALS_BATCH) {
        const batch = appIds.slice(start, start + ACHIEVEMENT_TOTALS_BATCH)
        const params: Record<string, string> = { steamid: steamId, language: 'english', max_achievements: '0' }
        batch.forEach((id, i) => (params[`appids[${i}]`] = String(id)))
        const body = await call('/IPlayerService/GetTopAchievementsForGames/v1/', params)
        for (const [appId, total] of parseAchievementTotals(body)) totals.set(appId, total)
      }
      return totals
    },

    async getPlayerAchievements(steamId, appId) {
      const path = '/ISteamUserStats/GetPlayerAchievements/v1/'
      const res = await callRaw(path, { steamid: steamId, appid: String(appId), l: 'english' })
      // HTTP 400 "Requested app has no stats": no achievements.
      if (res.status === 400) return { kind: 'none' }
      // HTTP 403 "Profile is not public" for a game marked as private in Steam, even with the owner's key.
      // A rejected key also answers 403, but without Steam's playerstats error.
      if (res.status === 403 && typeof field(field(res.body, 'playerstats'), 'error') === 'string') return { kind: 'private' }
      return { kind: 'list', achievements: parsePlayerAchievements(unwrap(path, res)) }
    },

    async getAchievementSchema(appId) {
      // Works without a key too; the key is sent anyway since the transport adds it.
      return parseAchievementSchema(await call('/IPlayerService/GetGameAchievements/v1/', { appid: String(appId), language: 'english' }))
    },

    async getUserAchievements(steamId, appId) {
      return parseUserAchievements(await call('/IPlayerService/GetUserAchievements/v1/', { appid: String(appId), steamid: steamId }))
    },
  }
}

/** App IDs per GetTopAchievementsForGames request; 100 took about 0.5 s (2026-12-08). */
export const ACHIEVEMENT_TOTALS_BATCH = 100

/** Exported for tests with recorded responses. Games without achievements come back without `total_achievements`. */
export function parseAchievementTotals(body: unknown): Map<number, number> {
  const games = field(field(body, 'response'), 'games')
  if (!Array.isArray(games)) throw invalid('GetTopAchievementsForGames', 'games is not an array')
  const totals = new Map<number, number>()
  for (const game of games) {
    const appId = field(game, 'appid')
    if (isId(appId)) totals.set(appId, Math.max(0, Math.floor(numberOr(field(game, 'total_achievements'), 0))))
  }
  return totals
}

/** Exported for tests with recorded responses. */
export function parsePlayerAchievements(body: unknown): PlayerAchievement[] {
  const stats = field(body, 'playerstats')
  // A game with stats but no achievements has no `achievements` array.
  if (field(stats, 'success') === false) return []
  return arrayOf(field(stats, 'achievements'))
    .map((raw): PlayerAchievement | null => {
      const id = field(raw, 'apiname')
      if (typeof id !== 'string' || id === '') return null
      const name = field(raw, 'name')
      const description = field(raw, 'description')
      const time = numberOr(field(raw, 'unlocktime'), 0)
      const achieved = field(raw, 'achieved') === 1
      return {
        id,
        name: typeof name === 'string' && name !== '' ? name : id,
        description: typeof description === 'string' ? description : '',
        // Achieved without a time (very old unlocks): known, but not when.
        unlockedAt: achieved ? new Date(Math.max(time, 1) * 1000) : null,
      }
    })
    .filter((a) => a !== null)
}

/**
 * Exported for tests with recorded responses. IPlayerService/GetGameAchievements; null when the game
 * has no achievements (`{"response":{}}`). Sets that are developer-only or not public count as archived.
 */
export function parseAchievementSchema(body: unknown): AchievementSchema | null {
  const response = field(body, 'response')
  const list = arrayOf(field(response, 'achievements'))
  if (list.length === 0) return null
  const achievements = list
    .map((raw): SchemaAchievement | null => {
      const id = field(raw, 'internal_name')
      const key = field(raw, 'internal_key')
      if (typeof id !== 'string' || id === '' || !isKey(key)) return null
      const name = field(raw, 'localized_name')
      const description = field(raw, 'localized_desc')
      const share = Number(field(raw, 'player_percent_unlocked'))
      const max = numberOr(field(raw, 'max_progress_int'), 0)
      return {
        id,
        key,
        name: typeof name === 'string' && name !== '' ? name : id,
        description: typeof description === 'string' ? description : '',
        hidden: field(raw, 'hidden') === true,
        setId: isKey(field(raw, 'groupid')) ? (field(raw, 'groupid') as number) : 0,
        archived: field(raw, 'archived') === true,
        globalPercent: field(raw, 'player_percent_unlocked') !== undefined && Number.isFinite(share) ? Math.min(100, Math.max(0, share)) : null,
        progressMax: max > 0 ? max : null,
      }
    })
    .filter((a) => a !== null)
  const sets = arrayOf(field(response, 'groups'))
    .map((raw) => {
      const id = field(raw, 'groupid')
      if (!isKey(id)) return null
      const name = field(raw, 'localized_name')
      const dlc = field(raw, 'dlcappid')
      return {
        id,
        name: typeof name === 'string' ? name : '',
        dlcAppId: isId(dlc) ? dlc : null,
        archived: field(raw, 'archived') === true || field(raw, 'developeronly') === true || field(raw, 'ispublic') === false,
      }
    })
    .filter((s) => s !== null)
  return { hash: schemaHash(response), sets, achievements }
}

/**
 * Exported for tests with recorded responses. IPlayerService/GetUserAchievements; null when the game
 * has no achievements. A game marked private and one with nothing unlocked both come without
 * `achievements` (ADR 0016).
 */
export function parseUserAchievements(body: unknown): UserAchievements | null {
  const response = field(body, 'response')
  const groups = field(response, 'groups')
  const list = field(response, 'achievements')
  if (!Array.isArray(groups) && !Array.isArray(list)) return null
  return {
    hash: schemaHash(response),
    achievements: arrayOf(list)
      .map((raw) => {
        const key = field(raw, 'internal_key')
        if (!isKey(key)) return null
        const time = numberOr(field(raw, 'unlock_time'), 0)
        const progress = field(raw, 'progress_int')
        return {
          key,
          unlockedAt: field(raw, 'unlocked') === true ? new Date(Math.max(time, 1) * 1000) : null,
          progress: typeof progress === 'number' && Number.isFinite(progress) ? progress : null,
        }
      })
      .filter((a) => a !== null),
    sets: arrayOf(groups)
      .map((raw) => {
        const id = field(raw, 'groupid')
        return isKey(id) ? { id, achievable: field(raw, 'is_achievable') !== false, completed: field(raw, 'is_completed') === true } : null
      })
      .filter((s) => s !== null),
  }
}

function schemaHash(response: unknown): number | null {
  const hash = field(response, 'schema_hash')
  return typeof hash === 'number' && Number.isFinite(hash) ? hash : null
}

/** Non-negative integer: set IDs start at 0. */
function isKey(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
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
  // `{"response":{}}` with HTTP 200: private "Game details", seen with a key from another account.
  // The owner's own key gets the games even when they're private (checked 2026-12-14).
  if (games === undefined) {
    throw new SteamApiError(
      'private-profile',
      'Steam returned no games for this profile. Use an API key from the same Steam account as the profile, or set "Game details" to Public in its privacy settings.',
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

/**
 * Exported for tests with recorded responses. Builds URLs from `assets.asset_url_format`
 * (e.g. `steam/apps/123/${FILENAME}?t=…`) and the hashed file names (e.g. `ab12…/header.jpg`).
 */
export function parseStoreImages(body: unknown): Map<number, GameImageUrls> {
  const items = field(field(body, 'response'), 'store_items')
  if (!Array.isArray(items)) throw invalid('GetItems', 'store_items is not an array')
  const images = new Map<number, GameImageUrls>()
  for (const item of items) {
    const appId = field(item, 'appid')
    const assets = field(item, 'assets')
    const format = field(assets, 'asset_url_format')
    if (typeof appId !== 'number' || typeof format !== 'string' || !format.includes('${FILENAME}')) continue
    const url = (name: unknown) =>
      typeof name === 'string' && SAFE_ASSET.test(name) ? STORE_ASSETS + format.replace('${FILENAME}', name) : null
    const header = url(field(assets, 'header'))
    if (header === null) continue
    images.set(appId, { header, capsule: url(field(assets, 'library_capsule')), hero: url(field(assets, 'library_hero')) })
  }
  return images
}

/**
 * Exported for tests with recorded responses. Every asked-for app is in the answer: apps the store
 * doesn't know (delisted, test builds) come with `success` other than 1 and `appid: 0`, so items are
 * keyed by `id`, and they map to null.
 */
/**
 * Exported for tests. Apps the store doesn't sell in the asked country: they come back like
 * unknown apps (`success` 15, `appid` 0) but with `unvailable_for_country_restriction` (Steam's spelling).
 */
export function parseRegionBlocked(body: unknown): number[] {
  const items = field(field(body, 'response'), 'store_items')
  return arrayOf(items)
    .filter((item) => field(item, 'success') !== 1 && field(item, 'unvailable_for_country_restriction') === true)
    .map((item) => field(item, 'id'))
    .filter(isId)
}

export function parseStoreDetails(body: unknown, country: string): Map<number, StoreDetails | null> {
  const items = field(field(body, 'response'), 'store_items')
  if (!Array.isArray(items)) throw invalid('GetItems', 'store_items is not an array')
  const details = new Map<number, StoreDetails | null>()
  for (const item of items) {
    const id = field(item, 'id')
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue
    details.set(id, field(item, 'success') === 1 ? parseItemDetails(item, country) : null)
  }
  return details
}

function parseItemDetails(item: unknown, country: string): StoreDetails {
  const basic = field(item, 'basic_info')
  const description = field(basic, 'short_description')
  const released = field(field(item, 'release'), 'steam_release_date')
  return {
    tags: arrayOf(field(item, 'tags'))
      .map((t): StoreTag | null => {
        const id = field(t, 'tagid')
        return isId(id) ? { id, weight: numberOr(field(t, 'weight'), 0) } : null
      })
      .filter((t) => t !== null)
      .slice(0, STORE_TAG_COUNT),
    categories: (['supported_player_categoryids', 'feature_categoryids', 'controller_categoryids'] as const).flatMap((key) =>
      arrayOf(field(field(item, 'categories'), key)).filter(isId),
    ),
    review: parseReview(field(field(item, 'reviews'), 'summary_filtered')),
    developers: names(field(basic, 'developers')),
    publishers: names(field(basic, 'publishers')),
    releasedAt: typeof released === 'number' && released > 0 ? new Date(released * 1000) : null,
    free: field(item, 'is_free') === true,
    description: typeof description === 'string' && description.trim() !== '' ? description.trim() : null,
    price: parsePrice(field(item, 'best_purchase_option'), country),
    unlisted: field(item, 'unlisted') === true,
  }
}

/**
 * `best_purchase_option`: amounts are strings of the smallest unit (`"739"`); `original_price_in_cents`
 * and `discount_pct` only come with a running discount. Null when there's no price (free, not for sale).
 */
function parsePrice(option: unknown, country: string): StorePrice | null {
  const cents = (value: unknown) => (typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : null)
  const text = (value: unknown) => (typeof value === 'string' && value.trim() !== '' && value.length <= 40 ? value.trim() : null)
  const finalCents = cents(field(option, 'final_price_in_cents'))
  const formatted = text(field(option, 'formatted_final_price'))
  if (finalCents === null || finalCents === 0 || formatted === null) return null
  const originalCents = cents(field(option, 'original_price_in_cents'))
  const discounted = originalCents !== null && originalCents > finalCents
  return {
    country,
    finalCents,
    formatted,
    originalCents: discounted ? originalCents : null,
    formattedOriginal: discounted ? text(field(option, 'formatted_original_price')) : null,
    discountPct: discounted ? Math.round(numberOr(field(option, 'discount_pct'), 0)) : 0,
  }
}

function parseReview(summary: unknown): StoreReview | null {
  const count = field(summary, 'review_count')
  const percent = field(summary, 'percent_positive')
  if (typeof count !== 'number' || typeof percent !== 'number' || count <= 0) return null
  const label = field(summary, 'review_score_label')
  return { percent, count, score: numberOr(field(summary, 'review_score'), 0), label: typeof label === 'string' ? label : '' }
}

/** Names from `[{ name: ... }]`, as GetItems lists developers and publishers. */
function names(value: unknown): string[] {
  return arrayOf(value)
    .map((v) => field(v, 'name'))
    .filter((n): n is string => typeof n === 'string' && n.trim() !== '')
}

/** Exported for tests. IStoreService/GetTagList: `{ response: { tags: [{ tagid, name }] } }`. */
export function parseTagList(body: unknown): Map<number, string> {
  const tags = field(field(body, 'response'), 'tags')
  if (!Array.isArray(tags)) throw invalid('GetTagList', 'tags is not an array')
  const result = new Map<number, string>()
  for (const tag of tags) {
    const id = field(tag, 'tagid')
    const name = field(tag, 'name')
    if (isId(id) && typeof name === 'string' && name !== '') result.set(id, name)
  }
  return result
}

/** Exported for tests. IStoreBrowseService/GetStoreCategories: `{ response: { categories: [{ categoryid, type, display_name }] } }`. */
export function parseStoreCategories(body: unknown): Map<number, StoreCategory> {
  const categories = field(field(body, 'response'), 'categories')
  if (!Array.isArray(categories)) throw invalid('GetStoreCategories', 'categories is not an array')
  const result = new Map<number, StoreCategory>()
  for (const category of categories) {
    const id = field(category, 'categoryid')
    const name = field(category, 'display_name')
    if (isId(id) && typeof name === 'string' && name !== '') result.set(id, { name, type: numberOr(field(category, 'type'), 0) })
  }
  return result
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/** Hashed asset paths look like `<hex>/header.jpg`; anything else is ignored. */
const SAFE_ASSET = /^[\w./-]+$/

function field(value: unknown, key: string): unknown {
  return value !== null && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
}

function numberOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function invalid(endpoint: string, detail: string): SteamApiError {
  return new SteamApiError('invalid-response', `Unexpected ${endpoint} response: ${detail}.`)
}

const SCREENSHOT = /^steam\/apps\/\d+\/[\w.-]+\.jpg(\?t=\d+)?$/
const MICROTRAILER = /^\d+\/\d+\/[0-9a-f]+\/\d+\/microtrailer\.(webm|mp4)$/
const TRAILER_POSTER = /^[\w/-]+\.jpg$/

/**
 * Exported for tests. GetItems with `include_screenshots` and `include_trailers`: screenshots are
 * paths under the store assets (`steam/apps/<id>/….jpg?t=…`, with a `.600x338` variant for
 * thumbnails); a trailer's microtrailer files are paths on the trailer CDN, its poster
 * (`screenshot_medium`) goes into `trailer_url_format`. Paths that don't look like that are left out.
 */
export function parseStoreMedia(body: unknown): StoreMedia | null {
  const item = arrayOf(field(field(body, 'response'), 'store_items'))[0]
  if (field(item, 'success') !== 1) return null
  const screenshots = arrayOf(field(field(item, 'screenshots'), 'all_ages_screenshots'))
    .map((s) => ({ name: field(s, 'filename'), ordinal: numberOr(field(s, 'ordinal'), 0) }))
    .filter((s): s is { name: string; ordinal: number } => typeof s.name === 'string' && SCREENSHOT.test(s.name))
    .sort((a, b) => a.ordinal - b.ordinal)
    .map(({ name }) => ({ full: STORE_ASSETS + name, thumb: STORE_ASSETS + name.replace(/\.jpg(\?|$)/, '.600x338.jpg$1') }))
  const trailers = arrayOf(field(field(item, 'trailers'), 'highlights')).map((t) => {
    const files = arrayOf(field(t, 'microtrailer')).map((m) => field(m, 'filename')).filter((f): f is string => typeof f === 'string' && MICROTRAILER.test(f))
    const video = (ext: string) => {
      const file = files.find((f) => f.endsWith(`.${ext}`))
      return file === undefined ? null : TRAILER_VIDEOS + file
    }
    const format = field(t, 'trailer_url_format')
    const poster = field(t, 'screenshot_medium')
    const name = field(t, 'trailer_name')
    return {
      name: typeof name === 'string' ? name : '',
      poster:
        typeof format === 'string' && format.startsWith('steam/apps/${FILENAME}') && typeof poster === 'string' && TRAILER_POSTER.test(poster)
          ? STORE_ASSETS + format.replace('${FILENAME}', poster)
          : null,
      webm: video('webm'),
      mp4: video('mp4'),
    }
  })
  return { screenshots, trailers: trailers.filter((t) => t.webm !== null || t.mp4 !== null) }
}
