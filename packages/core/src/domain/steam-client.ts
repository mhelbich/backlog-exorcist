/**
 * What the running Steam client knows about the library (ADR 0004). Read through the
 * client's devtools, so it's only available while Steam runs in debug mode.
 */

export interface SteamClientCollection {
  /** `favorite`, `uncategorized`, `type-*` for system collections; `uc-<random>` for the user's own. */
  readonly id: string
  readonly name: string
  /** Dynamic collections are filter-based; apps can't be added to them by hand. */
  readonly dynamic: boolean
  /** Whether apps can be added and removed by hand. */
  readonly editable: boolean
  readonly appIds: readonly number[]
}

/** One app as the Steam client describes it (an "app overview"). */
export interface ClientApp {
  readonly appId: number
  readonly name: string
  /** Steam's `app_type` bit value; see `appKind`. */
  readonly appType: number
  /** The full game, for playtests, servers and other companion apps. */
  readonly parentAppId: number | null
  /** Listed in the Steam library. False for apps the client knows by ID but shows nowhere (ended playtests). */
  readonly inLibrary: boolean
  readonly playtimeMinutes: number
  /** Unix seconds; null when unknown. */
  readonly lastPlayedAt: number | null
  /** Unix seconds; null when unknown. */
  readonly purchasedAt: number | null
  /** Steam review percentage without review bombs; null when the app has no reviews. */
  readonly reviewPercent: number | null
  /** Metacritic critic score, 0 to 100; null when Steam lists none. */
  readonly metacriticScore: number | null
  /** Bytes; null when the app isn't installed. */
  readonly sizeOnDisk: number | null
  /** Account ID of the owner. Differs from the user's own for games borrowed through Family Sharing. */
  readonly ownerAccountId: number | null
}

export interface SteamClientState {
  readonly hidden: readonly number[]
  readonly collections: readonly SteamClientCollection[]
  /** Every app in the library, plus requested apps the library doesn't list. */
  readonly apps: readonly ClientApp[]
  /** The store country Steam uses for prices (`GetIPCountry`, e.g. `DE`); null when it didn't say. */
  readonly country: string | null
}

/** A stored copy of the client state, so the app can show it while Steam isn't in debug mode. */
export interface ClientSnapshot extends SteamClientState {
  readonly readAt: Date
}

/** Steam's `app_type` values seen in app overviews (single bits). */
export const APP_TYPE = {
  game: 1,
  application: 2,
  tool: 4,
  demo: 8,
  soundtrack: 0x2000,
  /** Playtests are betas. */
  beta: 0x10000,
  shortcut: 0x40000000,
} as const

export const APP_KINDS = [
  'game',
  'playtest',
  'test-server',
  'tool',
  'demo',
  'soundtrack',
  'application',
  'shortcut',
  'other',
] as const
export type AppKind = (typeof APP_KINDS)[number]

/** Test servers are plain games to Steam; only the name gives them away. */
const TEST_SERVER = /\b(public test|test server|pts)\b/i

export function appKind(app: Pick<ClientApp, 'appType' | 'name'>): AppKind {
  const type = app.appType
  if (type === APP_TYPE.beta) return 'playtest'
  if (type === APP_TYPE.tool) return 'tool'
  if (type === APP_TYPE.demo) return 'demo'
  if (type === APP_TYPE.soundtrack) return 'soundtrack'
  if (type === APP_TYPE.shortcut) return 'shortcut'
  if (type === APP_TYPE.application) return 'application'
  if (type === APP_TYPE.game) return TEST_SERVER.test(app.name) ? 'test-server' : 'game'
  return 'other'
}

/** Collections worth showing per game: the user's own plus Favorites (not Uncategorized, Hidden or type-*). */
export function isShownCollection(collection: Pick<SteamClientCollection, 'id'>): boolean {
  return collection.id.startsWith('uc-') || collection.id === 'favorite'
}

export type SteamClientStatus =
  /** Connected, and every client method the bridge uses is there. */
  | { readonly kind: 'ready' }
  /** Nothing listens on the devtools port: Steam is closed or not in debug mode. */
  | { readonly kind: 'unavailable' }
  /** Connected, but the client hasn't loaded the library's collections yet (right after it starts). */
  | { readonly kind: 'loading' }
  /** Connected, but a Steam update removed or renamed methods the bridge needs. */
  | { readonly kind: 'api-changed'; readonly missing: readonly string[] }

/** The user collection apps can be added to: same name, static and editable. */
export function findWritableCollection(
  collections: readonly SteamClientCollection[],
  name: string,
): SteamClientCollection | undefined {
  return collections.find((c) => c.id.startsWith('uc-') && c.name === name && !c.dynamic && c.editable)
}
