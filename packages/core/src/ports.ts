import type { AchievementSchema, PlayerAchievementsAnswer, UserAchievements } from './domain/achievements.ts'
import type { GameImageUrls, OwnedGame, SteamId64 } from './domain/game.ts'
import type { ClientAppLogo } from './domain/logo.ts'
import type { ClientOwnership } from './domain/ownership.ts'
import type { SteamClientState, SteamClientStatus } from './domain/steam-client.ts'
import type { StoreCategory, StoreDetails, StoreMedia } from './domain/store.ts'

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
  /**
   * Tags, categories, reviews, basic info and today's price from the store, batched, with prices for
   * this store country (two capital letters; others mean US). Apps the store doesn't know map to null.
   */
  getStoreDetails(appIds: readonly number[], country: string): Promise<Map<number, StoreDetails | null>>
  /** Display names for tag and category IDs. */
  getStoreNames(): Promise<{ tags: Map<number, string>; categories: Map<number, StoreCategory> }>
  /** Screenshots and trailer previews of one game; null when the store doesn't know it. */
  getStoreMedia(appId: number): Promise<StoreMedia | null>
  /** How many achievements each game has, batched; games without any map to 0. */
  getAchievementTotals(steamId: SteamId64, appIds: readonly number[]): Promise<Map<number, number>>
  /** A game's achievements and sets with global shares (Player service, ADR 0016); null when it has none. */
  getAchievementSchema(appId: number): Promise<AchievementSchema | null>
  /** The user's unlocks, progress and set states in one game (Player service); null when it has none. */
  getUserAchievements(steamId: SteamId64, appId: number): Promise<UserAchievements | null>
  /**
   * The older per-game call; only used to tell a game marked private in Steam (`private`) from one
   * with nothing unlocked, which GetUserAchievements answers the same way.
   */
  getPlayerAchievements(steamId: SteamId64, appId: number): Promise<PlayerAchievementsAnswer>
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
  /** The game's library logo and its placement, loaded with its details; null when it has none. Read only. */
  appLogo(appId: number): Promise<ClientAppLogo | null>
  /** License flags per game, loaded with its details; apps without details are left out. Read only. */
  ownership(appIds: readonly number[]): Promise<ClientOwnership[]>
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
