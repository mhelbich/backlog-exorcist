import { beforeEach, describe, expect, it } from 'vitest'
import {
  APP_TYPE,
  createLibraryService,
  createSteamWebApi,
  formatPriceLike,
  isDelisted,
  isStale,
  LibraryRepository,
  namesNeeded,
  parseStoreCategories,
  parseRegionBlocked,
  parseStoreMedia,
  parseStoreDetails,
  parseTagList,
  STORE_ITEMS_BATCH,
  STORE_TAG_COUNT,
  type Clock,
  type LibraryService,
  type StoreNames,
  type StoreDetails,
  type StoreRecord,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage } from '../src/testing/fakes.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'
import { storeCategoriesResponse, storeDetailsResponse, tagListResponse } from './fixtures/store.ts'

const DAY = 24 * 60 * 60 * 1000
const PORTAL = 400
const WARFRAME = 230410
const ORI = 1057090
const DELISTED = 999999

function portalDetails(): StoreDetails {
  const details = parseStoreDetails(storeDetailsResponse, 'DE').get(PORTAL)
  if (!details) throw new Error('The fixture has no Portal.')
  return details
}

describe('parseStoreDetails', () => {
  const details = parseStoreDetails(storeDetailsResponse, 'DE')

  it('reads tags, categories, reviews and basic info', () => {
    expect(details.get(PORTAL)).toEqual({
      tags: [
        { id: 1664, weight: 1373 },
        { id: 5537, weight: 1034 },
        { id: 3839, weight: 836 },
      ],
      categories: [2, 22, 62, 28],
      review: { percent: 98, count: 176021, score: 9, label: 'Overwhelmingly Positive' },
      developers: ['Valve'],
      publishers: ['Valve'],
      releasedAt: new Date(1191999660 * 1000),
      free: false,
      description: null,
      price: { country: 'DE', finalCents: 245, formatted: '2,45€', originalCents: 979, formattedOriginal: '9,79€', discountPct: 75 },
      unlisted: false,
    })
    expect(details.get(WARFRAME)).toMatchObject({ free: true, description: 'Ninjas play free.', categories: [1, 9, 22], price: null })
  })

  it('keys items by id, so apps the store doesn\'t know (appid 0) map to null', () => {
    expect(details.has(0)).toBe(false)
    expect(details.get(DELISTED)).toBeNull()
  })

  it('treats a review summary without reviews as none, and caps the tags', () => {
    const many = Array.from({ length: STORE_TAG_COUNT + 5 }, (_, i) => ({ tagid: i + 1, weight: 100 - i }))
    const parsed = parseStoreDetails(
      { response: { store_items: [{ id: 7, success: 1, tags: many, reviews: { summary_filtered: { review_count: 0, percent_positive: 0 } } }] } },
      'DE',
    )
    expect(parsed.get(7)?.review).toBeNull()
    expect(parsed.get(7)?.tags).toHaveLength(STORE_TAG_COUNT)
  })

  it('reads the price without a discount, and none for free games or odd amounts', () => {
    const item = (option: unknown) => ({ id: 7, success: 1, best_purchase_option: option })
    const parsed = parseStoreDetails(
      {
        response: {
          store_items: [
            item({ final_price_in_cents: '499', formatted_final_price: '$4.99' }),
            { ...item({ final_price_in_cents: '0', formatted_final_price: 'Free' }), id: 8 },
            { ...item({ final_price_in_cents: 499, formatted_final_price: '$4.99' }), id: 9 },
            { id: 10, success: 1 },
          ],
        },
      },
      'US',
    )
    expect(parsed.get(7)?.price).toEqual({ country: 'US', finalCents: 499, formatted: '$4.99', originalCents: null, formattedOriginal: null, discountPct: 0 })
    for (const id of [8, 9, 10]) expect(parsed.get(id)?.price, String(id)).toBeNull()
  })

  it('rejects bodies without store_items', () => {
    expect(() => parseStoreDetails({ response: {} }, 'DE')).toThrow(expect.objectContaining({ kind: 'invalid-response' }) as Error)
  })
})

describe('store names', () => {
  it('parses tag and category lists', () => {
    expect(parseTagList(tagListResponse).get(1664)).toBe('Puzzle')
    expect(parseStoreCategories(storeCategoriesResponse).get(9)).toEqual({ name: 'Co-op', type: 1 })
    expect(() => parseTagList({ response: {} })).toThrow()
  })

  const names = (fetchedAt: string, tags: number[]): StoreNames => ({
    fetchedAt: new Date(fetchedAt),
    tags: new Map(tags.map((id) => [id, `Tag ${id}`])),
    categories: new Map(),
  })
  const records = new Map<number, StoreRecord>([
    [1, { fetchedAt: new Date('2026-12-01'), details: { ...portalDetails(), categories: [] } }],
  ])

  it('asks again when never fetched, too old, or when a tag has no name (at most daily)', () => {
    const now = new Date('2026-12-06T12:00:00Z')
    expect(namesNeeded(null, records, now)).toBe(true)
    expect(namesNeeded(names('2026-10-01', [1664, 5537, 3839]), records, now)).toBe(true)
    expect(namesNeeded(names('2026-12-01', [1664, 5537, 3839]), records, now)).toBe(false)
    expect(namesNeeded(names('2026-12-01', [1664]), records, now)).toBe(true)
    expect(namesNeeded(names('2026-12-06T08:00:00Z', [1664]), records, now)).toBe(false)
  })
})

describe('isStale', () => {
  it('is true for missing records and those at least a week old', () => {
    const now = new Date('2026-12-08T00:00:00Z')
    expect(isStale(undefined, now)).toBe(true)
    expect(isStale({ fetchedAt: new Date('2026-12-01T00:00:00Z'), details: null, regionChecked: true }, now)).toBe(true)
    expect(isStale({ fetchedAt: new Date('2026-12-02T00:00:00Z'), details: null, regionChecked: true }, now)).toBe(false)
    expect(isStale({ fetchedAt: new Date('2026-12-07T00:00:00Z'), details: null, regionChecked: true }, now, 1)).toBe(true)
  })

  it('is true for data fetched before prices, and for prices of another store country', () => {
    const now = new Date('2026-12-08T00:00:00Z')
    const fetchedAt = new Date('2026-12-07T00:00:00Z')
    const { price = null, ...withoutPrice } = portalDetails()
    expect(isStale({ fetchedAt, details: withoutPrice }, now)).toBe(true)
    expect(isStale({ fetchedAt, details: { ...withoutPrice, price } }, now, undefined, 'DE')).toBe(false)
    expect(isStale({ fetchedAt, details: { ...withoutPrice, price } }, now, undefined, 'US')).toBe(true)
    expect(isStale({ fetchedAt, details: { ...withoutPrice, price: null } }, now, undefined, 'US')).toBe(false)
  })
})

describe('store storage', () => {
  it('round-trips records and names, and reads corrupt data as empty', async () => {
    const storage = new MemoryStorage()
    const repo = new LibraryRepository(storage)
    const records = new Map<number, StoreRecord>([
      [PORTAL, { fetchedAt: new Date('2026-12-06T00:00:00Z'), details: portalDetails() }],
      [DELISTED, { fetchedAt: new Date('2026-12-06T00:00:00Z'), details: null }],
    ])
    await repo.saveStoreRecords(records)
    await expect(repo.getStoreRecords()).resolves.toEqual(records)

    const names: StoreNames = {
      fetchedAt: new Date('2026-12-06T00:00:00Z'),
      tags: parseTagList(tagListResponse),
      categories: parseStoreCategories(storeCategoriesResponse),
    }
    await repo.saveStoreNames(names)
    await expect(repo.getStoreNames()).resolves.toEqual(names)

    await storage.set('store.details.v1', '{"400": {"fetchedAt": "nope"}, "x": 1}')
    await storage.set('store.names.v1', '[]')
    await expect(repo.getStoreRecords()).resolves.toEqual(new Map())
    await expect(repo.getStoreNames()).resolves.toBeNull()
  })
})

describe('enrich', () => {
  let http: FakeHttpClient
  let storage: MemoryStorage
  let library: LibraryService
  let now: Date
  let storeStatus: number
  let namesStatus: number
  const clock: Clock = { now: () => now }

  const detailRequests = () =>
    http.requests
      .filter((u) => u.pathname === '/IStoreBrowseService/GetItems/v1/' && u.searchParams.get('input_json')?.includes('include_reviews'))
      .map((u) => (JSON.parse(u.searchParams.get('input_json') ?? '{}') as { ids: { appid: number }[] }).ids.map((i) => i.appid))
  const nameRequests = () => http.requests.filter((u) => u.pathname === '/IStoreService/GetTagList/v1/').length
  const entry = async (appId: number) => (await library.getLibrary())?.entries.find((e) => e.game.appId === appId)

  beforeEach(async () => {
    now = new Date('2026-12-06T12:00:00Z')
    storeStatus = 200
    namesStatus = 200
    http = new FakeHttpClient().on((url) => {
      switch (url.pathname) {
        case '/IPlayerService/GetOwnedGames/v1/':
          return { status: 200, body: ownedGamesResponse }
        case '/IStoreBrowseService/GetItems/v1/':
          // Images (include_assets) aren't part of these tests.
          return url.searchParams.get('input_json')?.includes('include_assets')
            ? { status: 200, body: { response: { store_items: [] } } }
            : { status: storeStatus, body: storeDetailsResponse }
        case '/IStoreService/GetTagList/v1/':
          return { status: namesStatus, body: tagListResponse }
        case '/IStoreBrowseService/GetStoreCategories/v1/':
          return { status: namesStatus, body: storeCategoriesResponse }
      }
      return undefined
    })
    storage = new MemoryStorage()
    const bridge = new FakeSteamClientBridge()
    bridge.country = 'DE'
    bridge.apps = [
      { appId: 1942280, name: 'Brotato', appType: APP_TYPE.game, parentAppId: null, inLibrary: true, playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: null, reviewPercent: null, metacriticScore: null, sizeOnDisk: null, ownerAccountId: 5 },
    ]
    library = createLibraryService({ api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }), storage, clock, bridge })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    await library.readFromSteam()
  })

  it('does nothing before the first refresh', async () => {
    const empty = createLibraryService({ api: createSteamWebApi({ http, apiKey: 'transport' }), storage: new MemoryStorage(), clock })
    await expect(empty.enrich()).resolves.toEqual({ due: 0, fetched: 0, unknown: 0, error: null })
  })

  it('looks up hero art once for image URLs stored before it, without the outdated legacy URL', async () => {
    await storage.set(
      'library.images.v1',
      JSON.stringify({ [PORTAL]: { header: 'https://example.test/400.jpg', capsule: null }, [WARFRAME]: { header: 'https://example.test/w.jpg', capsule: null, hero: null } }),
    )
    expect((await entry(PORTAL))?.images.hero).toBeUndefined()
    const imageLookups = (from: number) =>
      http.requests
        .slice(from)
        .map((u) => u.searchParams.get('input_json') ?? '')
        .filter((input) => input.includes('include_assets'))
        .map((input) => (JSON.parse(input) as { ids: { appid: number }[] }).ids.map((i) => i.appid))

    let from = http.requests.length
    await library.enrich()
    expect(imageLookups(from)).toEqual([[PORTAL]])
    // The store didn't return it, so it's marked as having none and not asked about again.
    expect((await entry(PORTAL))?.images.hero).toBeNull()
    from = http.requests.length
    await library.enrich()
    expect(imageLookups(from)).toEqual([])
  })

  it('fetches store data for the Web API games and the apps only the client lists', async () => {
    const before = (await library.getLibrary())?.storeMissing
    const progress: [number, number][] = []
    const result = await library.enrich({ onProgress: (done, total) => progress.push([done, total]) })

    expect(before).toBe(5)
    expect(detailRequests()).toEqual([[WARFRAME, ORI, PORTAL, DELISTED, 1942280]])
    // Ori and Brotato aren't in the recorded answer, so they stay due.
    expect(result).toEqual({ due: 5, fetched: 3, unknown: 1, error: null })
    expect(progress).toEqual([
      [0, 5],
      [5, 5],
    ])

    expect((await entry(PORTAL))?.store).toEqual({
      fetchedAt: now,
      tags: ['Puzzle', 'Puzzle Platformer', 'First-Person'],
      playerModes: ['Single-player'],
      features: ['Steam Achievements', 'Family Sharing', 'Full controller support'],
      review: { percent: 98, count: 176021, score: 9, label: 'Overwhelmingly Positive' },
      developers: ['Valve'],
      publishers: ['Valve'],
      releasedAt: new Date(1191999660 * 1000),
      free: false,
      description: null,
      price: { country: 'DE', finalCents: 245, formatted: '2,45€', originalCents: 979, formattedOriginal: '9,79€', discountPct: 75 },
      regionBlocked: false,
    })
    // Prices for the store country of the last Steam read.
    expect(http.requests.some((u) => u.searchParams.get('input_json')?.includes('"country_code":"DE"'))).toBe(true)
    // A tag without a name is left out.
    expect((await entry(WARFRAME))?.store?.tags).toEqual(['Free to Play', 'Multiplayer'])
    expect((await entry(DELISTED))?.store).toBeNull()
    expect((await library.getLibrary())?.storeMissing).toBe(2)
  })

  it('asks only for missing and stale apps, and fetches names once', async () => {
    await library.enrich()
    expect(nameRequests()).toBe(1)

    await library.enrich()
    expect(detailRequests().at(-1)).toEqual([ORI, 1942280])

    now = new Date(now.getTime() + 7 * DAY)
    await library.enrich()
    expect(detailRequests().at(-1)).toEqual([WARFRAME, ORI, PORTAL, DELISTED, 1942280])
    // Names are a week old and one tag of Warframe still has none: asked again (at most daily).
    expect(nameRequests()).toBe(2)
  })

  it('keeps what was fetched when a request fails, and reports it', async () => {
    // Enough apps for two requests; the second one fails.
    const extra = Array.from({ length: STORE_ITEMS_BATCH }, (_, i) => ({ appid: 5_000_000 + i, name: `Game ${i}`, playtime_forever: 0, rtime_last_played: 0 }))
    const bigLibrary = { response: { game_count: 4 + extra.length, games: [...ownedGamesResponse.response.games, ...extra] } }
    let calls = 0
    const http2 = new FakeHttpClient().on((url) => {
      if (url.pathname === '/IPlayerService/GetOwnedGames/v1/') return { status: 200, body: bigLibrary }
      if (url.pathname === '/IStoreBrowseService/GetItems/v1/') {
        if (url.searchParams.get('input_json')?.includes('include_assets')) return { status: 200, body: { response: { store_items: [] } } }
        calls += 1
        return calls === 1 ? { status: 200, body: storeDetailsResponse } : { status: 429, body: null }
      }
      if (url.pathname === '/IStoreService/GetTagList/v1/') return { status: 200, body: tagListResponse }
      if (url.pathname === '/IStoreBrowseService/GetStoreCategories/v1/') return { status: 200, body: storeCategoriesResponse }
      return undefined
    })
    const big = createLibraryService({ api: createSteamWebApi({ http: http2, apiKey: () => Promise.resolve(TEST_KEY) }), storage: new MemoryStorage(), clock })
    await big.connectProfile(TEST_STEAM_ID)
    await big.refresh()

    const result = await big.enrich()
    expect(result).toMatchObject({ due: 4 + STORE_ITEMS_BATCH, fetched: 3, error: expect.stringContaining('rate limiting') as string })
    expect((await big.getLibrary())?.entries.find((e) => e.game.appId === PORTAL)?.store?.tags).toContain('Puzzle')
  })

  it('reports a failed name lookup but keeps the details', async () => {
    namesStatus = 500
    const result = await library.enrich()
    expect(result.fetched).toBe(3)
    expect(result.error).toContain('HTTP 500')
    // Without names the tags can't be shown, but the review can.
    expect((await entry(PORTAL))?.store).toMatchObject({ tags: [], review: { percent: 98 } })
  })

  it('is forgotten by reset', async () => {
    await library.enrich()
    await library.reset()
    expect(storage.data.size).toBe(0)
  })
})

describe('formatPriceLike', () => {
  it('formats a total in the style of a store price', () => {
    expect(formatPriceLike('4,99€', 123456)).toBe('1.234,56€')
    expect(formatPriceLike('$4.99', 123456)).toBe('$1,234.56')
    expect(formatPriceLike('22,99 zł', 99)).toBe('0,99 zł')
    expect(formatPriceLike('¥ 1,980', 4567800)).toBe('¥ 45,678')
    expect(formatPriceLike('Free', 100)).toBeNull()
  })
})

describe('isDelisted', () => {
  // Recorded on 2026-12-08: Spec Ops: The Line answers success 1 with `unlisted: true`; GTA III (12100) with success 15.
  it('is true for unlisted pages and apps the store doesn’t know, false before a fetch', () => {
    const fetchedAt = new Date('2026-12-08T00:00:00Z')
    const specOps = parseStoreDetails({ response: { store_items: [{ id: 50300, success: 1, unlisted: true }, { id: 12100, success: 15 }] } }, 'DE')
    expect(isDelisted({ fetchedAt, details: specOps.get(50300) ?? null })).toBe(true)
    expect(isDelisted({ fetchedAt, details: specOps.get(12100) ?? null })).toBe(true)
    expect(isDelisted({ fetchedAt, details: portalDetails() })).toBe(false)
    expect(isDelisted(undefined)).toBe(false)
  })

  it('fetches data from before the flag again', () => {
    const { unlisted, ...before } = portalDetails()
    expect(unlisted).toBe(false)
    expect(isStale({ fetchedAt: new Date('2026-12-07T00:00:00Z'), details: before }, new Date('2026-12-08T00:00:00Z'))).toBe(true)
  })
})

describe('region-blocked apps', () => {
  // Recorded on 2026-12-08: Max Payne (12140) in DE answers like an unknown app, with the restriction flag.
  const blockedInDe = { response: { store_items: [{ item_type: 0, id: 12140, success: 15, visible: false, unvailable_for_country_restriction: true, appid: 0 }, { id: 999999, success: 15, visible: false, appid: 0 }] } }
  const soldInUs = {
    response: {
      store_items: [
        { id: 12140, success: 1, visible: true, appid: 12140, reviews: { summary_filtered: { review_count: 12940, percent_positive: 88, review_score: 8, review_score_label: 'Very Positive' } }, best_purchase_option: { final_price_in_cents: '349', formatted_final_price: '$3.49' } },
      ],
    },
  }

  it('finds apps blocked in the asked country, not apps the store doesn’t know', () => {
    expect(parseRegionBlocked(blockedInDe)).toEqual([12140])
  })

  it('takes details of blocked apps from the US store, without a price', async () => {
    const http = new FakeHttpClient().on((url) => {
      const input = url.searchParams.get('input_json') ?? ''
      return { status: 200, body: input.includes('"country_code":"US"') ? soldInUs : blockedInDe }
    })
    const api = createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) })
    const details = await api.getStoreDetails([12140, 999999], 'DE')
    expect(details.get(12140)).toMatchObject({ regionBlocked: true, price: null, review: { percent: 88 } })
    expect(details.get(999999)).toBeNull()
    expect(isDelisted({ fetchedAt: new Date(), details: details.get(12140) ?? null })).toBe(false)
  })

  it('fetches unknown apps from before the check once more', () => {
    const now = new Date('2026-12-08T00:00:00Z')
    const fetchedAt = new Date('2026-12-07T00:00:00Z')
    expect(isStale({ fetchedAt, details: null }, now)).toBe(true)
    expect(isStale({ fetchedAt, details: null, regionChecked: true }, now)).toBe(false)
  })
})

describe('parseStoreMedia', () => {
  // Shapes recorded on 2026-12-09 (Brotato and Max Payne); hashes shortened.
  const body = (item: object) => ({ response: { store_items: [{ id: 1942280, success: 1, appid: 1942280, ...item }] } })
  const ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/'

  it('builds screenshot and thumbnail URLs in the store order', () => {
    const media = parseStoreMedia(
      body({
        screenshots: {
          all_ages_screenshots: [
            { filename: 'steam/apps/12140/0000003257.jpg?t=1737136163', ordinal: 2 },
            { filename: 'steam/apps/1942280/ss_79be0eea.jpg?t=1796270201', ordinal: 1 },
            { filename: '../evil.jpg', ordinal: 3 },
          ],
        },
      }),
    )
    expect(media?.screenshots).toEqual([
      { full: `${ASSETS}steam/apps/1942280/ss_79be0eea.jpg?t=1796270201`, thumb: `${ASSETS}steam/apps/1942280/ss_79be0eea.600x338.jpg?t=1796270201` },
      { full: `${ASSETS}steam/apps/12140/0000003257.jpg?t=1737136163`, thumb: `${ASSETS}steam/apps/12140/0000003257.600x338.jpg?t=1737136163` },
    ])
  })

  it('takes microtrailers from the trailer CDN and the poster from the store assets', () => {
    const media = parseStoreMedia(
      body({
        trailers: {
          highlights: [
            {
              trailer_name: 'Full Release Trailer',
              trailer_url_format: 'steam/apps/${FILENAME}?t=1729849696',
              microtrailer: [
                { filename: '1942280/776977/3c3b7251/1750742089/microtrailer.webm', type: 'video/webm' },
                { filename: '1942280/776977/3c3b7251/1750742089/microtrailer.mp4', type: 'video/mp4' },
              ],
              adaptive_trailers: [{ cdn_path: '1942280/776977/3c3b7251/1750742089/hls_264_master.m3u8', encoding: 'hls_h264' }],
              screenshot_medium: '257068272/b863cc9a/movie_600x337.jpg',
            },
            { trailer_name: 'Streams only', adaptive_trailers: [{ cdn_path: 'x/dash_av1.mpd', encoding: 'dash_av1' }] },
          ],
        },
      }),
    )
    expect(media?.trailers).toEqual([
      {
        name: 'Full Release Trailer',
        poster: `${ASSETS}steam/apps/257068272/b863cc9a/movie_600x337.jpg?t=1729849696`,
        webm: 'https://video.akamai.steamstatic.com/store_trailers/1942280/776977/3c3b7251/1750742089/microtrailer.webm',
        mp4: 'https://video.akamai.steamstatic.com/store_trailers/1942280/776977/3c3b7251/1750742089/microtrailer.mp4',
      },
    ])
  })

  it('is null for apps the store doesn’t know', () => {
    expect(parseStoreMedia({ response: { store_items: [{ id: 999999, success: 15, appid: 0 }] } })).toBeNull()
  })
})
