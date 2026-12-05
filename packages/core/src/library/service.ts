import {
  legacyImageUrls,
  playtimeBucket,
  type GameImageUrls,
  type OwnedGame,
  type PlaytimeBucket,
  type SteamId64,
} from '../domain/game.ts'
import type { Mark } from '../domain/mark.ts'
import { parseProfileInput } from '../domain/profile-input.ts'
import { systemClock, type Clock, type KeyValueStorage, type SteamWebApi } from '../ports.ts'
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
  readonly entries: readonly LibraryEntry[]
  readonly summary: LibrarySummary
}

export interface LibraryServiceDeps {
  readonly api: SteamWebApi
  readonly storage: KeyValueStorage
  readonly clock?: Clock
}

export function createLibraryService({ api, storage, clock = systemClock }: LibraryServiceDeps) {
  const repo = new LibraryRepository(storage)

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
     * Then look up current image URLs; a failed lookup doesn't fail the refresh.
     */
    async refresh(): Promise<RefreshResult> {
      const steamId = await repo.getSteamId()
      if (steamId === null) throw new NoProfileError()
      const games = await api.getOwnedGames(steamId)
      const snapshot: LibrarySnapshot = { steamId, fetchedAt: clock.now(), games }
      await repo.saveSnapshot(snapshot)

      let imagesResolved: number | null = null
      try {
        const fresh = await api.getStoreImages(games.map((g) => g.appId))
        const merged = new Map(await repo.getImages())
        for (const [appId, urls] of fresh) merged.set(appId, urls)
        await repo.saveImages(merged)
        imagesResolved = fresh.size
      } catch {
        // Images are cosmetic: keep the previous URLs and the legacy fallback.
      }
      return { snapshot, imagesResolved }
    },

    /** The stored library joined with local marks; null until the first refresh. */
    async getLibrary(): Promise<LibraryView | null> {
      const [snapshot, marks, images] = await Promise.all([repo.getSnapshot(), repo.getMarks(), repo.getImages()])
      if (snapshot === null) return null
      const entries = snapshot.games.map((game) => ({
        game,
        mark: marks.get(game.appId) ?? null,
        bucket: playtimeBucket(game),
        images: images.get(game.appId) ?? legacyImageUrls(game.appId),
      }))
      return { steamId: snapshot.steamId, fetchedAt: snapshot.fetchedAt, entries, summary: summarize(entries) }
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
