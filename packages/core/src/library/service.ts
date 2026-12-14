import {
  accountIdOf,
  legacyImageUrls,
  playtimeBucket,
  type GameImageUrls,
  type OwnedGame,
  type PlaytimeBucket,
  type SteamId64,
} from '../domain/game.ts'
import {
  achievementListDue,
  achievementTotalDue,
  isMultiplayerMode,
  looksMultiplayer,
  mergeAchievements,
  setName,
  summarizeAchievements,
  type Achievement,
  type AchievementRecord,
  type AchievementSchema,
  type UserAchievements,
  type AchievementSet,
  type AchievementSummary,
  type SchemaAchievement,
} from '../domain/achievements.ts'
import { junkScore, type JunkScore } from '../domain/junk.ts'
import { logoDue, toGameLogo, type GameLogo, type LogoRecord } from '../domain/logo.ts'
import { acquisitionOf, OWNERSHIP_BATCH, ownershipDue, type Acquisition, type OwnershipRecord } from '../domain/ownership.ts'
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
  DEFAULT_STORE_COUNTRY,
  isDelisted,
  isStale,
  namesNeeded,
  type StoreNames,
  type StoreMedia,
  type StorePrice,
  type StoreRecord,
  type StoreReview,
} from '../domain/store.ts'
import { STORE_ITEMS_BATCH } from '../steam/web-api.ts'
import { systemClock, type Clock, type KeyValueStorage, type SteamClientBridge, type SteamWebApi } from '../ports.ts'
import { LibraryRepository, type LibrarySnapshot } from './repository.ts'
import { noActivity, type ActivityArea, type ActivityLog } from '../activity/log.ts'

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
  /** Achievement progress; null when the game has none or they weren't checked yet (syncAchievements). */
  readonly achievements: AchievementSummary | null
  /** How it came into the library, from the client's license flags; null until checked (syncOwnership). */
  readonly acquisition: Acquisition | null
  /** No longer in the Steam store (unlisted page, or unknown to the store); false until store data was fetched. */
  readonly delisted: boolean
  /** How likely it's junk (ADR 0018); null for marked games and apps that aren't triaged. */
  readonly junk: JunkScore | null
}

export interface OwnershipSyncResult {
  /** Apps whose license flags were missing or old. */
  readonly due: number
  readonly checked: number
  /** Why it stopped early or didn't run; what was checked until then is kept. Null when all went well. */
  readonly error: string | null
}

export interface AchievementSyncOptions {
  /** Called before the first per-game request and after each game. */
  readonly onProgress?: (done: number, total: number) => void
  /** Games fetched at the same time; default 4. */
  readonly concurrency?: number
}

export interface AchievementSyncResult {
  /** Games whose total was checked. */
  readonly checked: number
  /** Games whose list was missing or out of date. */
  readonly due: number
  readonly fetched: number
  /** Why it stopped early; what was fetched until then is kept. Null when all went well. */
  readonly error: string | null
}

/** One achievement for a detail view; `maybeMultiplayer` only for games with a multiplayer mode. */
export interface AchievementItem extends Achievement {
  readonly maybeMultiplayer: boolean
}

/** One set of a game's achievements for a detail view. */
export interface AchievementGroup {
  readonly id: number
  /** "Base game" for the default set; games without sets have one group named "Achievements". */
  readonly name: string
  readonly dlc: boolean
  /** False for DLC the user doesn't own. */
  readonly achievable: boolean
  readonly archived: boolean
  /** Whether its achievements count towards 100%. */
  readonly counted: boolean
  /** Not archived ones. */
  readonly total: number
  readonly unlocked: number
  /** Locked ones first, easiest (most common) first; then unlocked ones, newest first; archived ones last. */
  readonly achievements: readonly AchievementItem[]
}

export interface GameAchievements {
  readonly summary: AchievementSummary | null
  readonly fetchedAt: Date | null
  /** Null until fetched, for private games, and for unplayed games Steam has no list for. */
  readonly groups: readonly AchievementGroup[] | null
  /**
   * Never played: the list (if any) is Steam's schema with nothing unlocked, looked up when the
   * details ask for it; the background sync only fetches lists of played games (ADR 0015).
   */
  readonly unplayed: boolean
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
  /** Today's price in the store country of the last Steam read; null when not for sale on its own or not fetched yet. */
  readonly price: StorePrice | null
  /** Not sold in the store country (tags and reviews come from the US store). */
  readonly regionBlocked: boolean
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
  /** Where syncs, marks and errors are recorded for the Activity page; nowhere by default. */
  readonly activity?: ActivityLog
}

export function createLibraryService({ api, storage, clock = systemClock, bridge, activity = noActivity }: LibraryServiceDeps) {
  const repo = new LibraryRepository(storage)
  /** Store media per game for this session: they're only looked at, so they aren't stored. */
  const media = new Map<number, Promise<StoreMedia | null>>()
  /** Achievement schemas of unplayed games for this session, for their details; failures aren't kept. */
  const schemas = new Map<number, Promise<AchievementSchema | null>>()
  function schemaFor(appId: number): Promise<AchievementSchema | null> {
    const known = schemas.get(appId)
    if (known) return known
    const lookup = api.getAchievementSchema(appId).catch(() => {
      schemas.delete(appId)
      return null
    })
    schemas.set(appId, lookup)
    return lookup
  }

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

  const service = {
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
      const country = client?.country ?? DEFAULT_STORE_COUNTRY
      const due = [...webApiIds, ...clientOnlyApps(client, webApiIds)].filter((id) => isStale(records.get(id), now, maxAgeDays, country))

      let fetched = 0
      let unknown = 0
      let error: string | null = null
      let unsaved = 0
      onProgress?.(0, due.length)
      for (let start = 0; start < due.length; start += STORE_ITEMS_BATCH) {
        const batch = due.slice(start, start + STORE_ITEMS_BATCH)
        let answer: Map<number, StoreRecord['details']>
        try {
          answer = await api.getStoreDetails(batch, country)
        } catch (e) {
          error = e instanceof Error ? e.message : 'The store lookup failed.'
          break
        }
        const fetchedAt = clock.now()
        for (const id of batch) {
          // Apps missing from the answer are asked about again next time.
          if (!answer.has(id)) continue
          const details = answer.get(id) ?? null
          records.set(id, { fetchedAt, details, regionChecked: true })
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

      // Image URLs stored before hero art was fetched: look them up again (cosmetic, so failures are ignored).
      // Apps the store doesn't return get `hero: null`, so they aren't asked about on every run.
      const withoutHero = [...(await repo.getImages())].filter(([, urls]) => urls.hero === undefined).map(([id]) => id)
      if ((await updateImages(withoutHero)) !== null && withoutHero.length > 0) {
        const images = new Map(await repo.getImages())
        for (const id of withoutHero) {
          const urls = images.get(id)
          if (urls && urls.hero === undefined) images.set(id, { ...urls, hero: null })
        }
        await repo.saveImages(images)
      }
      return { due: due.length, fetched, unknown, error }
    },

    /**
     * Check achievement totals (batched, at most daily), then fetch the achievement list and global
     * shares for played games whose list is missing or out of date, most recently played first
     * (ADR 0015). Progress is saved along the way; a failure stops the run but keeps what was
     * fetched and is reported in the result rather than thrown.
     */
    async syncAchievements({ onProgress, concurrency = 4 }: AchievementSyncOptions = {}): Promise<AchievementSyncResult> {
      const [snapshot, client, stored] = await Promise.all([repo.getSnapshot(), repo.getClientSnapshot(), repo.getAchievementRecords()])
      if (snapshot === null) return { checked: 0, due: 0, fetched: 0, error: null }
      const { steamId } = snapshot
      const games = libraryGames(snapshot, client)
      const records = new Map(stored)

      /**
       * One game's record from the Player service (ADR 0016): the user's side first, the schema only
       * when its hash changed. Nothing unlocked may mean the game is marked private; the older call tells.
       */
      async function fetchAchievements(appId: number, old: AchievementRecord | undefined): Promise<AchievementRecord> {
        const user = await api.getUserAchievements(steamId, appId)
        const at = clock.now()
        const base = { ...(old ?? emptyAchievementRecord(at)), fetchedAt: at, fetchedTotal: old?.total ?? null, private: false }
        if (user === null) return { ...base, total: 0, schemaHash: null, achievements: [], sets: [] }
        if (!user.achievements.some((a) => a.unlockedAt !== null)) {
          const answer = await api.getPlayerAchievements(steamId, appId)
          if (answer.kind === 'private') return { ...base, private: true, achievements: null, sets: [] }
        }
        const schema = (old !== undefined && user.hash !== null && old.schemaHash === user.hash ? storedSchema(old) : null) ?? (await api.getAchievementSchema(appId))
        if (schema === null) return { ...base, total: 0, schemaHash: null, achievements: [], sets: [] }
        const { achievements, sets } = mergeAchievements(schema, user)
        return { ...base, schemaHash: schema.hash ?? user.hash ?? 0, achievements, sets }
      }

      let checked = 0
      const unchecked = games.filter((g) => achievementTotalDue(records.get(g.appId), clock.now())).map((g) => g.appId)
      if (unchecked.length > 0) {
        try {
          const totals = await api.getAchievementTotals(steamId, unchecked)
          const checkedAt = clock.now()
          for (const [appId, total] of totals) {
            const old = records.get(appId)
            records.set(appId, old ? { ...old, total, checkedAt } : { ...emptyAchievementRecord(checkedAt), total })
            checked += 1
          }
          await repo.saveAchievementRecords(records)
        } catch (e) {
          return { checked: 0, due: 0, fetched: 0, error: errorText(e, 'The achievement totals could not be fetched.') }
        }
      }

      const now = clock.now()
      const due = games
        .filter((g) => achievementListDue(records.get(g.appId), g, now))
        .sort((a, b) => (b.lastPlayedAt?.getTime() ?? 0) - (a.lastPlayedAt?.getTime() ?? 0))
      let fetched = 0
      let next = 0
      let error: string | null = null
      // Saves run one after another; each writes the records as they are by then.
      let saving = Promise.resolve()
      const save = () => (saving = saving.then(() => repo.saveAchievementRecords(records)))
      onProgress?.(0, due.length)

      async function worker(): Promise<void> {
        while (error === null) {
          const game = due[next]
          next += 1
          if (game === undefined) return
          try {
            records.set(game.appId, await fetchAchievements(game.appId, records.get(game.appId)))
            fetched += 1
            if (fetched % 20 === 0) void save()
            onProgress?.(fetched, due.length)
          } catch (e) {
            error ??= errorText(e, 'The achievements could not be fetched.')
          }
        }
      }
      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, due.length)) }, worker))
      await save()
      return { checked, due: due.length, fetched, error }
    },

    /** One game's achievements for a detail view; null when nothing is known about them. */
    async getAchievements(appId: number): Promise<GameAchievements | null> {
      const [snapshot, client, records, storeRecords, storeNames] = await Promise.all([
        repo.getSnapshot(),
        repo.getClientSnapshot(),
        repo.getAchievementRecords(),
        repo.getStoreRecords(),
        repo.getStoreNames(),
      ])
      const record = records.get(appId)
      const game = snapshot === null ? undefined : libraryGames(snapshot, client).find((g) => g.appId === appId)
      if (record === undefined || game === undefined) return null
      const multiplayer = isMultiplayerGame(storeInfo(storeRecords.get(appId), storeNames))
      const unplayed = game.playtimeMinutes === 0 && game.lastPlayedAt === null
      let { achievements, sets } = record
      // An unplayed game has no stored list: everything would be locked, so the sync skips it. For its
      // details, Steam's schema gives the list (names, descriptions, global shares), all locked.
      if (achievements === null && unplayed && !record.private) {
        const schema = await schemaFor(appId)
        if (schema !== null) ({ achievements, sets } = mergeAchievements(schema, NOTHING_UNLOCKED))
      }
      return {
        summary: summarizeAchievements(record, game, multiplayer),
        fetchedAt: record.fetchedAt,
        groups: achievements === null ? null : achievementGroups(achievements, sets, multiplayer),
        unplayed,
      }
    },

    /**
     * Screenshots and trailer previews for a game's details, from the store, once per session.
     * Cosmetic: a failed lookup gives null and is tried again next time.
     */
    getMedia(appId: number): Promise<StoreMedia | null> {
      const known = media.get(appId)
      if (known) return known
      const lookup = api.getStoreMedia(appId).catch(() => {
        media.delete(appId)
        return null
      })
      media.set(appId, lookup)
      return lookup
    },

    /**
     * The game's library logo for its details: the stored one, looked up in the Steam client when
     * it's missing or old and Steam runs in debug mode. Cosmetic: a failed lookup keeps what's stored.
     */
    async getLogo(appId: number): Promise<GameLogo | null> {
      const stored = (await repo.getLogoRecords()).get(appId)
      if (!bridge || !logoDue(stored, clock.now())) return stored?.logo ?? null
      let record: LogoRecord
      try {
        const raw = await bridge.appLogo(appId)
        record = { logo: raw === null ? null : toGameLogo(appId, raw), fetchedAt: clock.now() }
      } catch {
        return stored?.logo ?? null
      }
      // Read again: other games' lookups may have finished meanwhile.
      const records = await repo.getLogoRecords()
      records.set(appId, record)
      await repo.saveLogoRecords(records)
      return record.logo
    },

    /**
     * Check license flags (how each game was obtained) for library apps without them or with old
     * ones, in batches through the Steam client. Needs Steam in debug mode; otherwise it checks nothing
     * and they wait for the next time. Progress is saved after each batch; a failure stops the run.
     */
    async syncOwnership({ onProgress }: { readonly onProgress?: (done: number, total: number) => void } = {}): Promise<OwnershipSyncResult> {
      const [snapshot, client, stored] = await Promise.all([repo.getSnapshot(), repo.getClientSnapshot(), repo.getOwnershipRecords()])
      if (!bridge || snapshot === null || client === null) return { due: 0, checked: 0, error: null }
      const webApiIds = new Set(snapshot.games.map((g) => g.appId))
      const now = clock.now()
      const due = [...webApiIds, ...clientOnlyApps(client, webApiIds)].filter((id) => ownershipDue(stored.get(id), now))
      if (due.length === 0) return { due: 0, checked: 0, error: null }
      if ((await bridge.status().catch(() => null))?.kind !== 'ready') {
        return { due: due.length, checked: 0, error: null }
      }
      const records = new Map(stored)
      let checked = 0
      onProgress?.(0, due.length)
      for (let start = 0; start < due.length; start += OWNERSHIP_BATCH) {
        const batch = due.slice(start, start + OWNERSHIP_BATCH)
        let answer
        try {
          answer = await bridge.ownership(batch)
        } catch (e) {
          await repo.saveOwnershipRecords(records)
          return { due: due.length, checked, error: e instanceof Error ? e.message : String(e) }
        }
        const checkedAt = clock.now()
        const byId = new Map(answer.map((o) => [o.appId, o]))
        for (const id of batch) {
          const found = byId.get(id)
          // Without details (removed apps, odd licenses) it's remembered as unknown, not asked about every time.
          const record: OwnershipRecord = found ? { flags: found.flags, freeApp: found.freeApp, checkedAt } : { flags: null, freeApp: false, checkedAt }
          records.set(id, record)
          checked += 1
        }
        await repo.saveOwnershipRecords(records)
        onProgress?.(checked, due.length)
      }
      return { due: due.length, checked, error: null }
    },

    /** The stored library joined with local marks and the last Steam client read; null until the first refresh. */
    async getLibrary(): Promise<LibraryView | null> {
      const [snapshot, marks, images, client, storeRecords, storeNames, achievementRecords, ownership] = await Promise.all([
        repo.getSnapshot(),
        repo.getMarks(),
        repo.getImages(),
        repo.getClientSnapshot(),
        repo.getStoreRecords(),
        repo.getStoreNames(),
        repo.getAchievementRecords(),
        repo.getOwnershipRecords(),
      ])
      if (snapshot === null) return null
      const steam = steamInfoLookup(client, accountIdOf(snapshot.steamId))
      const now = clock.now()
      const webApiIds = new Set(snapshot.games.map((g) => g.appId))
      const clientOnly = (client?.apps ?? []).filter((a) => isClientOnly(a, webApiIds)).map(clientGame)
      const entries = [...snapshot.games, ...clientOnly].map((game): LibraryEntry => {
        const info = steam(game.appId, !webApiIds.has(game.appId))
        const record = storeRecords.get(game.appId)
        const store = storeInfo(record, storeNames)
        const mark = marks.get(game.appId) ?? null
        const triage = info === null || (info.inLibrary && info.kind === 'game')
        const achievements = summarizeAchievements(achievementRecords.get(game.appId), game, isMultiplayerGame(store))
        // Family Sharing is known from the client read even before the flags are checked.
        const acquisition = acquisitionOf(ownership.get(game.appId)) ?? (info?.sharedBy != null ? 'family' : null)
        const delisted = isDelisted(record)
        // Only for games still to decide: marked ones and tools, playtests and the like get none.
        const junk =
          triage && mark === null
            ? junkScore(
                {
                  playtimeMinutes: game.playtimeMinutes,
                  lastPlayedAt: game.lastPlayedAt,
                  purchasedAt: info?.purchasedAt ?? null,
                  acquisition,
                  removedFromStore: record !== undefined && record.details === null,
                  unlisted: record?.details?.unlisted === true,
                  review: store?.review ?? null,
                  metacritic: info?.metacriticScore ?? null,
                  achievementsTotal: achievements?.total ?? null,
                  achievementsUnlocked: achievements?.unlocked ?? null,
                },
                now,
              )
            : null
        return {
          game,
          mark,
          bucket: playtimeBucket(game),
          images: images.get(game.appId) ?? legacyImageUrls(game.appId),
          steam: info,
          triage,
          store,
          achievements,
          acquisition,
          delisted,
          junk,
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

  /** Records an error for the Activity page and passes it on. */
  async function failed(area: ActivityArea, error: unknown): Promise<never> {
    await activity.record({ kind: 'error', area, message: errorText(error, 'Something went wrong.') })
    throw error
  }
  const noted = async <R extends { readonly error: string | null }>(area: ActivityArea, result: R): Promise<R> => {
    if (result.error !== null) await activity.record({ kind: 'error', area, message: result.error })
    return result
  }
  /** Game names for the activity, from the snapshot and the last client read. */
  async function namesOf(appIds: readonly number[]): Promise<{ appId: number; name: string }[]> {
    const [snapshot, client] = await Promise.all([repo.getSnapshot(), repo.getClientSnapshot()])
    const names = new Map([...(client?.apps ?? []).map((a) => [a.appId, a.name] as const), ...(snapshot?.games ?? []).map((g) => [g.appId, g.name] as const)])
    return appIds.map((appId) => ({ appId, name: names.get(appId) ?? `App ${appId}` }))
  }

  // The same service, with what it does recorded in the activity (syncs, marks, errors).
  return {
    ...service,
    async refresh(): Promise<RefreshResult> {
      const started = clock.now().getTime()
      const result = await service.refresh().catch((e: unknown) => failed('library', e))
      await activity.record({ kind: 'sync', source: 'library', count: result.snapshot.games.length, ms: clock.now().getTime() - started })
      return result
    },
    /** `record: false` for reads that are part of something else (a review or an apply), which would only add noise. */
    async readFromSteam({ record = true }: { readonly record?: boolean } = {}): Promise<ReadFromSteamResult> {
      const started = clock.now().getTime()
      const result = await service.readFromSteam().catch((e: unknown) => failed('steam', e))
      if (record) await activity.record({ kind: 'sync', source: 'steam', count: result.apps, ms: clock.now().getTime() - started })
      return result
    },
    async setMark(appIds: readonly number[], mark: Mark | null): Promise<void> {
      await service.setMark(appIds, mark)
      if (appIds.length > 0) await activity.record({ kind: 'marks', mark, games: await namesOf(appIds) })
    },
    enrich: async (options?: EnrichOptions) => noted('store', await service.enrich(options)),
    syncAchievements: async (options?: AchievementSyncOptions) => noted('achievements', await service.syncAchievements(options)),
    syncOwnership: async (options?: Parameters<typeof service.syncOwnership>[0]) => noted('ownership', await service.syncOwnership(options)),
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
    price: d.price ?? null,
    regionBlocked: d.regionBlocked === true,
  }
}

/** Apps the library lists that the Web API doesn't return; they become entries of their own. */
function isClientOnly(app: ClientApp, webApiIds: ReadonlySet<number>): boolean {
  return app.inLibrary && !webApiIds.has(app.appId)
}

function clientOnlyApps(client: ClientSnapshot | null, webApiIds: ReadonlySet<number>): number[] {
  return (client?.apps ?? []).filter((a) => isClientOnly(a, webApiIds)).map((a) => a.appId)
}

/** Every game an entry exists for: the Web API's, then the ones only the client lists. */
function libraryGames(snapshot: LibrarySnapshot, client: ClientSnapshot | null): OwnedGame[] {
  const webApiIds = new Set(snapshot.games.map((g) => g.appId))
  return [...snapshot.games, ...(client?.apps ?? []).filter((a) => isClientOnly(a, webApiIds)).map(clientGame)]
}

function isMultiplayerGame(store: StoreInfo | null): boolean {
  return store?.playerModes.some(isMultiplayerMode) ?? false
}

/** Achievements per set, in the schema's set order; sets without achievements are left out. */

/** The user's side of an unplayed game: nothing unlocked, every set achievable. */
const NOTHING_UNLOCKED: UserAchievements = { hash: null, achievements: [], sets: [] }
function achievementGroups(achievements: readonly Achievement[], sets: readonly AchievementSet[], multiplayer: boolean): AchievementGroup[] {
  const known = sets.length > 0 ? sets : [{ id: 0, name: 'Achievements', dlcAppId: null, archived: false, achievable: true, completed: false }]
  const orphans = achievements.filter((a) => !known.some((s) => s.id === a.setId))
  return known
    .map((set): AchievementGroup => {
      const own = achievements.filter((a) => a.setId === set.id || (set === known[0] && orphans.includes(a)))
      const items = own.map((a): AchievementItem => ({ ...a, maybeMultiplayer: multiplayer && looksMultiplayer(a) }))
      const live = items.filter((a) => !a.archived)
      const locked = live.filter((a) => a.unlockedAt === null).sort((a, b) => (b.globalPercent ?? -1) - (a.globalPercent ?? -1))
      const unlocked = live.filter((a) => a.unlockedAt !== null).sort((a, b) => (b.unlockedAt?.getTime() ?? 0) - (a.unlockedAt?.getTime() ?? 0))
      return {
        id: set.id,
        name: sets.length > 0 ? setName(set) : set.name,
        dlc: set.dlcAppId !== null,
        achievable: set.achievable,
        archived: set.archived,
        counted: set.achievable && !set.archived,
        total: live.length,
        unlocked: unlocked.length,
        achievements: [...locked, ...unlocked, ...items.filter((a) => a.archived)],
      }
    })
    .filter((g) => g.achievements.length > 0)
}

function emptyAchievementRecord(checkedAt: Date): AchievementRecord {
  return { total: 0, checkedAt, fetchedAt: null, fetchedTotal: null, schemaHash: null, achievements: null, sets: [], private: false }
}

/** The schema a stored record was built from, so an unchanged hash needs no new request; null if it can't be rebuilt. */
function storedSchema(record: AchievementRecord): AchievementSchema | null {
  if (record.schemaHash === null || record.achievements === null) return null
  const achievements: SchemaAchievement[] = []
  for (const a of record.achievements) {
    if (a.key === null) return null
    const { id, name, description, hidden, setId, archived, globalPercent } = a
    achievements.push({ id, key: a.key, name, description, hidden, setId, archived, globalPercent, progressMax: a.progress?.max ?? null })
  }
  return { hash: record.schemaHash, sets: record.sets.map(({ id, name, dlcAppId, archived }) => ({ id, name, dlcAppId, archived })), achievements }
}

function errorText(e: unknown, fallback: string): string {
  return e instanceof Error ? e.message : fallback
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
  const byMark: Record<Mark | 'unmarked', number> = { keep: 0, junk: 0, unmarked: 0 }
  let totalPlaytimeMinutes = 0
  for (const { game, mark, bucket } of entries) {
    byBucket[bucket] += 1
    byMark[mark ?? 'unmarked'] += 1
    totalPlaytimeMinutes += game.playtimeMinutes
  }
  return { total: entries.length, totalPlaytimeMinutes, byBucket, byMark }
}
