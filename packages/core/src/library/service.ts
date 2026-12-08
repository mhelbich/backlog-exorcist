import {
  accountIdOf,
  legacyImageUrls,
  playtimeBucket,
  type GameImageUrls,
  type OwnedGame,
  type PlaytimeBucket,
  type SteamId64,
} from '../domain/game.ts'
import type { Mark } from '../domain/mark.ts'
import {
  appKind,
  findWritableCollection,
  isShownCollection,
  type AppKind,
  type ClientApp,
  type ClientSnapshot,
  type SteamClientState,
} from '../domain/steam-client.ts'
import { parseProfileInput } from '../domain/profile-input.ts'
import {
  CATEGORY_TYPE,
  isStale,
  namesNeeded,
  type StoreNames,
  type StoreRecord,
  type StoreReview,
} from '../domain/store.ts'
import { STORE_ITEMS_BATCH } from '../steam/web-api.ts'
import { systemClock, type Clock, type KeyValueStorage, type SteamClientBridge, type SteamWebApi } from '../ports.ts'
import { LibraryRepository, type LibrarySnapshot } from './repository.ts'

export class ProfileNotFoundError extends Error {
  override readonly name = 'ProfileNotFoundError'
}

export class NoProfileError extends Error {
  override readonly name = 'NoProfileError'
  constructor() {
    super('No Steam profile is connected yet.')
  }
}

export interface LibraryEntry {
  readonly game: OwnedGame
  readonly mark: Mark | null
  readonly bucket: PlaytimeBucket
  /** From the store when known, otherwise the legacy URL pattern (which 404s for many newer games). */
  readonly images: GameImageUrls
  /** What the Steam client said about the app at the last "read from Steam"; null if it wasn't read or didn't know it. */
  readonly steam: SteamInfo | null
  /** Whether the game belongs in triage: a real game that Steam lists, Family Sharing included. Tools, playtests and the like don't. */
  readonly triage: boolean
  /** Store data (tags, reviews, ...); null until it was fetched, or when the store doesn't know the app. */
  readonly store: StoreInfo | null
}

/** An app's store data with tag and category names resolved. IDs without a known name are left out. */
export interface StoreInfo {
  readonly fetchedAt: Date
  /** Tag names, the most voted first. */
  readonly tags: readonly string[]
  /** Single-player, Multi-player, Co-op and the like. */
  readonly playerModes: readonly string[]
  /** Other categories: Steam features (achievements, cloud, ...) and controller support. */
  readonly features: readonly string[]
  readonly review: StoreReview | null
  readonly developers: readonly string[]
  readonly publishers: readonly string[]
  readonly releasedAt: Date | null
  readonly free: boolean
  readonly description: string | null
}

export interface SteamInfo {
  readonly kind: AppKind
  /** False for apps Steam knows but shows nowhere, such as ended playtests. */
  readonly inLibrary: boolean
  readonly hidden: boolean
  /** Names of the user's collections (and Favorites) that contain the app. */
  readonly collections: readonly string[]
  readonly parentAppId: number | null
  readonly purchasedAt: Date | null
  readonly reviewPercent: number | null
  /** Critic score from Metacritic as the Steam client lists it; null for most smaller games. */
  readonly metacriticScore: number | null
  /** Not listed by the Web API: known only from the Steam client (tools, servers, free licenses, shared games). */
  readonly clientOnly: boolean
  /** Owner's account ID when the game is borrowed through Family Sharing; null for the user's own (Steam leaves the owner unset for those). */
  readonly sharedBy: number | null
}

export interface RefreshResult {
  readonly snapshot: LibrarySnapshot
  /** How many games got image URLs from the store; null if the lookup failed (old URLs are kept). */
  readonly imagesResolved: number | null
}

export interface LibrarySummary {
  readonly total: number
  readonly totalPlaytimeMinutes: number
  readonly byBucket: Readonly<Record<PlaytimeBucket, number>>
  readonly byMark: Readonly<Record<Mark | 'unmarked', number>>
}

export interface LibraryView {
  readonly steamId: SteamId64
  readonly fetchedAt: Date
  /** When the Steam client was last read; null if never. */
  readonly steamReadAt: Date | null
  readonly entries: readonly LibraryEntry[]
  /** The collections entries can show, from the client snapshot; empty before the first read. */
  readonly collections: readonly CollectionInfo[]
  /** Counts over the triage entries only. */
  readonly summary: LibrarySummary
  /** Entries whose store data was never fetched (enrich() fills them in). */
  readonly storeMissing: number
}

export interface EnrichOptions {
  /** Records at least this old are fetched again; default STORE_DETAILS_MAX_AGE_DAYS. */
  readonly maxAgeDays?: number
  /** Called before the first request and after each one. */
  readonly onProgress?: (done: number, total: number) => void
}

export interface EnrichResult {
  /** Apps whose store data was missing or stale. */
  readonly due: number
  readonly fetched: number
  /** Of the fetched apps, how many the store doesn't know. */
  readonly unknown: number
  /** Why it stopped early or the names failed; what was fetched until then is kept. Null when all went well. */
  readonly error: string | null
}

export interface CollectionInfo {
  /** Steam's ID: `uc-...` for the user's own, `favorite` for Favorites. */
  readonly id: string
  readonly name: string
  /** Filled by Steam from filters; the app shows it but doesn't change it. */
  readonly dynamic: boolean
  /** A static user collection the app can add games to and remove them from. */
  readonly writable: boolean
  readonly size: number
}

export interface ReadFromSteamResult {
  readonly apps: number
  readonly hidden: number
  readonly collections: number
  /**
   * How many apps only the client lists got image URLs from the store (only those without any are asked);
   * null if the lookup failed.
   */
  readonly imagesResolved: number | null
  /** What was read and stored. */
  readonly state: SteamClientState
}

export class NoSteamClientError extends Error {
  override readonly name = 'NoSteamClientError'
  constructor() {
    super('This app has no connection to the Steam client.')
  }
}

export interface LibraryServiceDeps {
  readonly api: SteamWebApi
  readonly storage: KeyValueStorage
  readonly clock?: Clock
  /** The running Steam client (desktop only); needed for readFromSteam. */
  readonly bridge?: SteamClientBridge
}

export function createLibraryService({ api, storage, clock = systemClock, bridge }: LibraryServiceDeps) {
  const repo = new LibraryRepository(storage)

  /**
   * Look up current image URLs for these apps and merge them into the stored ones. Returns how many
   * resolved, or null if the lookup failed: images are cosmetic, so the previous URLs and the legacy
   * fallback stay.
   */
  async function updateImages(appIds: readonly number[]): Promise<number | null> {
    if (appIds.length === 0) return 0
    try {
      const fresh = await api.getStoreImages(appIds)
      const merged = new Map(await repo.getImages())
      for (const [appId, urls] of fresh) merged.set(appId, urls)
      await repo.saveImages(merged)
      return fresh.size
    } catch {
      return null
    }
  }

  return {
    /** Parse what the user typed, resolve custom URLs, and remember the profile. */
    async connectProfile(input: string): Promise<SteamId64> {
      const ref = parseProfileInput(input)
      const steamId = ref.kind === 'steamid' ? ref.steamId : await api.resolveVanityUrl(ref.vanity)
      if (steamId === null) throw new ProfileNotFoundError(`No Steam profile found for "${input.trim()}".`)
      await repo.setSteamId(steamId)
      return steamId
    },

    getSteamId: () => repo.getSteamId(),

    /**
     * Fetch the owned games from Steam and replace the local snapshot. Marks are kept.
     * Then look up current image URLs, also for the apps only the last client read lists;
     * a failed lookup doesn't fail the refresh.
     */
    async refresh(): Promise<RefreshResult> {
      const steamId = await repo.getSteamId()
      if (steamId === null) throw new NoProfileError()
      const games = await api.getOwnedGames(steamId)
      const snapshot: LibrarySnapshot = { steamId, fetchedAt: clock.now(), games }
      await repo.saveSnapshot(snapshot)

      const webApiIds = new Set(games.map((g) => g.appId))
      const clientOnly = clientOnlyApps(await repo.getClientSnapshot(), webApiIds)
      const imagesResolved = await updateImages([...webApiIds, ...clientOnly])
      return { snapshot, imagesResolved }
    },

    /**
     * Read apps, hidden status and collections from the running Steam client and store them.
     * Read only. Also asks for the Web API's games the library doesn't list (ended playtests).
     * Apps only the client lists (Family Sharing, some free licenses) that have no image URLs yet
     * are looked up in the store: the Web API's refresh doesn't know them.
     */
    async readFromSteam(): Promise<ReadFromSteamResult> {
      if (!bridge) throw new NoSteamClientError()
      const owned = (await repo.getSnapshot())?.games.map((g) => g.appId) ?? []
      const readAt = clock.now()
      const state = await bridge.readState(owned)
      await repo.saveClientSnapshot({ ...state, readAt })

      const images = await repo.getImages()
      const missing = clientOnlyApps({ ...state, readAt }, new Set(owned)).filter((id) => !images.has(id))
      const imagesResolved = await updateImages(missing)
      return { apps: state.apps.length, hidden: state.hidden.length, collections: state.collections.length, imagesResolved, state }
    },

    /**
     * Fetch store data (tags, categories, reviews, basic info) for every app in the library whose
     * record is missing or at least `maxAgeDays` old, one request per batch of apps, then the tag and
     * category names if needed. Progress is saved along the way; a failure stops the run but keeps
     * what was fetched and is reported in the result rather than thrown.
     */
    async enrich({ maxAgeDays, onProgress }: EnrichOptions = {}): Promise<EnrichResult> {
      const [snapshot, client, stored] = await Promise.all([repo.getSnapshot(), repo.getClientSnapshot(), repo.getStoreRecords()])
      if (snapshot === null) return { due: 0, fetched: 0, unknown: 0, error: null }
      const webApiIds = new Set(snapshot.games.map((g) => g.appId))
      const records = new Map(stored)
      const now = clock.now()
      const due = [...webApiIds, ...clientOnlyApps(client, webApiIds)].filter((id) => isStale(records.get(id), now, maxAgeDays))

      let fetched = 0
      let unknown = 0
      let error: string | null = null
      let unsaved = 0
      onProgress?.(0, due.length)
      for (let start = 0; start < due.length; start += STORE_ITEMS_BATCH) {
        const batch = due.slice(start, start + STORE_ITEMS_BATCH)
        let answer: Map<number, StoreRecord['details']>
        try {
          answer = await api.getStoreDetails(batch)
        } catch (e) {
          error = e instanceof Error ? e.message : 'The store lookup failed.'
          break
        }
        const fetchedAt = clock.now()
        for (const id of batch) {
          // Apps missing from the answer are asked about again next time.
          if (!answer.has(id)) continue
          const details = answer.get(id) ?? null
          records.set(id, { fetchedAt, details })
          fetched += 1
          if (details === null) unknown += 1
        }
        unsaved += 1
        // Each save rewrites the whole value, so save every few batches rather than after each.
        if (unsaved >= 10) {
          await repo.saveStoreRecords(records)
          unsaved = 0
        }
        onProgress?.(Math.min(start + STORE_ITEMS_BATCH, due.length), due.length)
      }
      if (unsaved > 0) await repo.saveStoreRecords(records)

      try {
        if (namesNeeded(await repo.getStoreNames(), records, clock.now())) {
          const { tags, categories } = await api.getStoreNames()
          await repo.saveStoreNames({ fetchedAt: clock.now(), tags, categories })
        }
      } catch (e) {
        error ??= e instanceof Error ? e.message : 'The tag names could not be fetched.'
      }
      return { due: due.length, fetched, unknown, error }
    },

    /** The stored library joined with local marks and the last Steam client read; null until the first refresh. */
    async getLibrary(): Promise<LibraryView | null> {
      const [snapshot, marks, images, client, storeRecords, storeNames] = await Promise.all([
        repo.getSnapshot(),
        repo.getMarks(),
        repo.getImages(),
        repo.getClientSnapshot(),
        repo.getStoreRecords(),
        repo.getStoreNames(),
      ])
      if (snapshot === null) return null
      const steam = steamInfoLookup(client, accountIdOf(snapshot.steamId))
      const webApiIds = new Set(snapshot.games.map((g) => g.appId))
      const clientOnly = (client?.apps ?? []).filter((a) => isClientOnly(a, webApiIds)).map(clientGame)
      const entries = [...snapshot.games, ...clientOnly].map((game): LibraryEntry => {
        const info = steam(game.appId, !webApiIds.has(game.appId))
        return {
          game,
          mark: marks.get(game.appId) ?? null,
          bucket: playtimeBucket(game),
          images: images.get(game.appId) ?? legacyImageUrls(game.appId),
          steam: info,
          triage: info === null || (info.inLibrary && info.kind === 'game'),
          store: storeInfo(storeRecords.get(game.appId), storeNames),
        }
      })
      return {
        steamId: snapshot.steamId,
        fetchedAt: snapshot.fetchedAt,
        steamReadAt: client?.readAt ?? null,
        entries,
        collections: (client?.collections ?? []).filter(isShownCollection).map((c) => ({
          id: c.id,
          name: c.name,
          dynamic: c.dynamic,
          writable: findWritableCollection([c], c.name) !== undefined,
          size: c.appIds.length,
        })),
        summary: summarize(entries.filter((e) => e.triage)),
        storeMissing: entries.filter((e) => !storeRecords.has(e.game.appId)).length,
      }
    },

    /** Set (or with null, clear) the same mark on several games at once. */
    async setMark(appIds: readonly number[], mark: Mark | null): Promise<void> {
      const marks = new Map(await repo.getMarks())
      for (const appId of appIds) {
        if (mark === null) marks.delete(appId)
        else marks.set(appId, mark)
      }
      await repo.saveMarks(marks)
    },

    /** Forget profile, snapshot, marks and image URLs. */
    reset: () => repo.clear(),
  }
}

export type LibraryService = ReturnType<typeof createLibraryService>

/** Builds a lookup from app ID to what the client snapshot says about it. */
function steamInfoLookup(
  client: ClientSnapshot | null,
  ownAccountId: number,
): (appId: number, clientOnly: boolean) => SteamInfo | null {
  if (client === null) return () => null
  const apps = new Map(client.apps.map((a) => [a.appId, a]))
  const hidden = new Set(client.hidden)
  const collectionsOf = new Map<number, string[]>()
  for (const c of client.collections.filter(isShownCollection)) {
    for (const id of c.appIds) collectionsOf.set(id, [...(collectionsOf.get(id) ?? []), c.name])
  }
  return (appId, clientOnly) => {
    const app = apps.get(appId)
    if (!app) return null
    return {
      kind: appKind(app),
      inLibrary: app.inLibrary,
      hidden: hidden.has(appId),
      collections: collectionsOf.get(appId) ?? [],
      parentAppId: app.parentAppId,
      purchasedAt: app.purchasedAt === null ? null : new Date(app.purchasedAt * 1000),
      reviewPercent: app.reviewPercent,
      metacriticScore: app.metacriticScore,
      clientOnly,
      sharedBy: app.ownerAccountId !== null && app.ownerAccountId !== ownAccountId ? app.ownerAccountId : null,
    }
  }
}

function storeInfo(record: StoreRecord | undefined, names: StoreNames | null): StoreInfo | null {
  if (record?.details == null) return null
  const d = record.details
  const categories = d.categories.map((id) => names?.categories.get(id)).filter((c) => c !== undefined)
  return {
    fetchedAt: record.fetchedAt,
    tags: d.tags.map((t) => names?.tags.get(t.id)).filter((name) => name !== undefined),
    playerModes: categories.filter((c) => c.type === CATEGORY_TYPE.playerMode).map((c) => c.name),
    features: categories.filter((c) => c.type !== CATEGORY_TYPE.playerMode).map((c) => c.name),
    review: d.review,
    developers: d.developers,
    publishers: d.publishers,
    releasedAt: d.releasedAt,
    free: d.free,
    description: d.description,
  }
}

/** Apps the library lists that the Web API doesn't return; they become entries of their own. */
function isClientOnly(app: ClientApp, webApiIds: ReadonlySet<number>): boolean {
  return app.inLibrary && !webApiIds.has(app.appId)
}

function clientOnlyApps(client: ClientSnapshot | null, webApiIds: ReadonlySet<number>): number[] {
  return (client?.apps ?? []).filter((a) => isClientOnly(a, webApiIds)).map((a) => a.appId)
}

/** An app only the client knows, shaped like a Web API game. */
function clientGame(app: ClientApp): OwnedGame {
  return {
    appId: app.appId,
    name: app.name,
    playtimeMinutes: app.playtimeMinutes,
    playtimeTwoWeeksMinutes: 0,
    lastPlayedAt: app.lastPlayedAt === null ? null : new Date(app.lastPlayedAt * 1000),
    iconHash: null,
  }
}

export function summarize(entries: readonly LibraryEntry[]): LibrarySummary {
  const byBucket: Record<PlaytimeBucket, number> = { never: 0, 'under-1h': 0, played: 0 }
  const byMark: Record<Mark | 'unmarked', number> = { keep: 0, junk: 0, 'play-next': 0, completed: 0, unmarked: 0 }
  let totalPlaytimeMinutes = 0
  for (const { game, mark, bucket } of entries) {
    byBucket[bucket] += 1
    byMark[mark ?? 'unmarked'] += 1
    totalPlaytimeMinutes += game.playtimeMinutes
  }
  return { total: entries.length, totalPlaytimeMinutes, byBucket, byMark }
}
