/** A SteamID64 such as 76561198000000000, kept as a string because it exceeds Number.MAX_SAFE_INTEGER. */
export type SteamId64 = string & { readonly __brand: 'SteamId64' }

const STEAM_ID64 = /^7656119\d{10}$/

export function isSteamId64(value: string): value is SteamId64 {
  return STEAM_ID64.test(value)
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

const CDN = 'https://cdn.cloudflare.steamstatic.com/steam/apps'

export const gameImages = {
  /** 460x215 store header, available for almost every app. */
  header: (appId: number) => `${CDN}/${appId}/header.jpg`,
  /** 600x900 portrait capsule used by the Steam library; missing for some old apps. */
  capsule: (appId: number) => `${CDN}/${appId}/library_600x900.jpg`,
  icon: (appId: number, iconHash: string) =>
    `https://media.steampowered.com/steamcommunity/public/images/apps/${appId}/${iconHash}.jpg`,
} as const
