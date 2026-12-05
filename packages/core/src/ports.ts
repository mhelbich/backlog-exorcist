import type { OwnedGame, SteamId64 } from './domain/game.ts'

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
}

export const systemClock: Clock = { now: () => new Date() }
