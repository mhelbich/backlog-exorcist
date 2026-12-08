/** A SteamID64 such as 76561198000000000, kept as a string because it exceeds Number.MAX_SAFE_INTEGER. */
export type SteamId64 = string & { readonly __brand: 'SteamId64' }

const STEAM_ID64 = /^7656119\d{10}$/

export function isSteamId64(value: string): value is SteamId64 {
  return STEAM_ID64.test(value)
}

/** The 32-bit account ID inside a SteamID64; the Steam client uses it as an app's owner. */
export function accountIdOf(steamId: SteamId64): number {
  return Number(BigInt(steamId) - BigInt('76561197960265728'))
}

export function asSteamId64(value: string): SteamId64 {
  if (!isSteamId64(value)) throw new Error(`Not a SteamID64: ${value}`)
  return value
}

export interface OwnedGame {
  readonly appId: number
  readonly name: string
  readonly playtimeMinutes: number
  readonly playtimeTwoWeeksMinutes: number
  /** null when Steam reports the game as never launched. */
  readonly lastPlayedAt: Date | null
  /** Hash for the small library icon; null if Steam sent none. */
  readonly iconHash: string | null
}

export type PlaytimeBucket = 'never' | 'under-1h' | 'played'

export function playtimeBucket(game: Pick<OwnedGame, 'playtimeMinutes'>): PlaytimeBucket {
  if (game.playtimeMinutes === 0) return 'never'
  if (game.playtimeMinutes < 60) return 'under-1h'
  return 'played'
}

/** Image URLs for one game, as resolved from the store (or the legacy fallback). */
export interface GameImageUrls {
  /** 460x215 store header. */
  readonly header: string
  /** 600x900 portrait library capsule; null when Steam has none. */
  readonly capsule: string | null
  /**
   * 3840x1240 library hero art, for a detail header; null when the store has none. Undefined for URLs
   * stored before hero art was fetched; enrich() looks those up again.
   */
  readonly hero?: string | null
}

const CDN = 'https://cdn.cloudflare.steamstatic.com/steam/apps'

/**
 * Legacy URL patterns. Newer games keep their images under hashed paths, so these 404 for them;
 * use the URLs from `SteamWebApi.getStoreImages` and fall back to these only when the store has none.
 */
export const gameImages = {
  /** 460x215 store header, available for almost every app. */
  header: (appId: number) => `${CDN}/${appId}/header.jpg`,
  /** 600x900 portrait capsule used by the Steam library; missing for some old apps. */
  capsule: (appId: number) => `${CDN}/${appId}/library_600x900.jpg`,
  icon: (appId: number, iconHash: string) =>
    `https://media.steampowered.com/steamcommunity/public/images/apps/${appId}/${iconHash}.jpg`,
} as const

export function legacyImageUrls(appId: number): GameImageUrls {
  // No legacy hero: the old library_hero.jpg path serves outdated art for many games (seen 2026-12-08).
  return { header: gameImages.header(appId), capsule: gameImages.capsule(appId), hero: null }
}
