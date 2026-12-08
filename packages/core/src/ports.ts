import type { PlayerAchievementsAnswer } from './domain/achievements.ts'
import type { GameImageUrls, OwnedGame, SteamId64 } from './domain/game.ts'
import type { SteamClientState, SteamClientStatus } from './domain/steam-client.ts'
import type { StoreCategory, StoreDetails } from './domain/store.ts'

/**
 * Ports: the only way core reaches the outside world.
 * Adapters (Node, Tauri) implement these; tests use in-memory fakes.
 */

export interface HttpResponse {
  readonly status: number
  /** Parsed JSON body, or null if the body was empty or not JSON. */
  readonly body: unknown
}

export interface HttpClient {
  get(url: string, init?: { readonly signal?: AbortSignal }): Promise<HttpResponse>
}

/** Minimal persistent key-value store. Values are opaque strings (core serializes). */
export interface KeyValueStorage {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}

export interface Clock {
  now(): Date
}

/** Read-only slice of the official Steam Web API that core needs. */
export interface SteamWebApi {
  /** Returns null when no profile has this custom URL. */
  resolveVanityUrl(vanity: string): Promise<SteamId64 | null>
  getOwnedGames(steamId: SteamId64): Promise<OwnedGame[]>
  /** Current image URLs from the store, batched. Apps the store doesn't know are absent from the map. */
  getStoreImages(appIds: readonly number[]): Promise<Map<number, GameImageUrls>>
  /** Tags, categories, reviews and basic info from the store, batched. Apps the store doesn't know map to null. */
  getStoreDetails(appIds: readonly number[]): Promise<Map<number, StoreDetails | null>>
  /** Display names for tag and category IDs. */
  getStoreNames(): Promise<{ tags: Map<number, string>; categories: Map<number, StoreCategory> }>
  /** How many achievements each game has, batched; games without any map to 0. */
  getAchievementTotals(steamId: SteamId64, appIds: readonly number[]): Promise<Map<number, number>>
  /** The user's achievements in one game; `none` when it has none, `private` when the game is marked private in Steam. */
  getPlayerAchievements(steamId: SteamId64, appId: number): Promise<PlayerAchievementsAnswer>
  /** Share of all players per achievement (API name → 0 to 100); empty when the game has none. */
  getGlobalAchievementPercentages(appId: number): Promise<Map<string, number>>
}

/**
 * The running Steam client, reached through its devtools (ADR 0004). Writes are reversible:
 * hide/unhide, adding apps to collections and taking them out again. Nothing here removes games
 * from the account (ADR 0005).
 */
export interface SteamClientBridge {
  status(): Promise<SteamClientStatus>
  /**
   * Hidden set, collections and every app in the library. `extraAppIds` asks for apps the library
   * may not list (ended playtests); unknown IDs are skipped.
   */
  readState(extraAppIds?: readonly number[]): Promise<SteamClientState>
  setHidden(appIds: readonly number[], hidden: boolean): Promise<void>
  /** Adds apps to the static user collection with this name, creating it if there's none. */
  addToCollection(name: string, appIds: readonly number[]): Promise<void>
  /** Takes apps out of the static user collection with this name; does nothing if there's none. */
  removeFromCollection(name: string, appIds: readonly number[]): Promise<void>
  /** Creates an empty static collection, unless a writable one with this name exists. */
  createCollection(name: string): Promise<void>
  /** Renames the static user collection with this ID (`uc-...`); its ID stays the same. */
  renameCollection(id: string, name: string): Promise<void>
  /** Deletes the static user collection with this ID; the games stay in the library. Gone already: nothing to do. */
  deleteCollection(id: string): Promise<void>
  /**
   * Closes the Steam client (like Steam → Exit) and starts it again, in debug mode or normally.
   * In debug mode it resolves once the devtools answer; the client may still be loading.
   */
  restart(debug: boolean): Promise<void>
}

export const systemClock: Clock = { now: () => new Date() }
