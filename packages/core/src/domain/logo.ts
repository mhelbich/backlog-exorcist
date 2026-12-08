import { isRecord } from '../util/json.ts'

/**
 * A game's library logo and where Steam places it over the hero art. The store's GetItems has no
 * logo; the Steam client loads it with the game's details (`libraryAssets.strLogoImage` and
 * `logoPosition`), so it's read per game through the devtools and kept (docs/steam-integration.md).
 */

export const LOGO_PINS = ['BottomLeft', 'UpperLeft', 'CenterCenter', 'UpperCenter', 'BottomCenter'] as const
export type LogoPin = (typeof LOGO_PINS)[number]

/** A box of this share of the hero's width and height, pinned there; the logo fits inside it. */
export interface LogoPosition {
  readonly pin: LogoPin
  readonly widthPct: number
  readonly heightPct: number
}

export interface GameLogo {
  readonly url: string
  readonly position: LogoPosition
}

/** What the Steam client answers for one game (the bridge's `appLogo`); null fields are unknown. */
export interface ClientAppLogo {
  /** The asset path below the app's folder, e.g. `227554ea…/logo.png` or plain `logo.png`. */
  readonly file: string
  /** Steam's `rt_store_asset_mtime`, appended as `?t=` like the client does, so a changed logo isn't cached. */
  readonly assetTime: number | null
  readonly pinned: string | null
  readonly widthPct: number | null
  readonly heightPct: number | null
}

/** Steam's placement when the developer set none. */
export const DEFAULT_LOGO_POSITION: LogoPosition = { pin: 'BottomLeft', widthPct: 50, heightPct: 50 }

/** Logos are looked up again after this long, while Steam runs in debug mode. */
export const LOGO_MAX_AGE_DAYS = 30

const STORE_ASSETS = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/'
/** An optional hash folder and a plain file name; nothing that could leave the app's folder. */
const LOGO_FILE = /^(?:[0-9a-f]{40}\/)?[\w-]{1,60}\.png$/

const isPin = (value: unknown): value is LogoPin => typeof value === 'string' && (LOGO_PINS as readonly string[]).includes(value)
const pct = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.min(100, Math.round(value)) : fallback

export function toLogoPosition(pinned: unknown, widthPct: unknown, heightPct: unknown): LogoPosition {
  return {
    pin: isPin(pinned) ? pinned : DEFAULT_LOGO_POSITION.pin,
    widthPct: pct(widthPct, DEFAULT_LOGO_POSITION.widthPct),
    heightPct: pct(heightPct, DEFAULT_LOGO_POSITION.heightPct),
  }
}

/** The logo's URL on the store CDN and its placement; null for a file name that doesn't look like one. */
export function toGameLogo(appId: number, raw: ClientAppLogo): GameLogo | null {
  if (!Number.isSafeInteger(appId) || appId <= 0 || !LOGO_FILE.test(raw.file)) return null
  const time = raw.assetTime !== null && Number.isSafeInteger(raw.assetTime) && raw.assetTime > 0 ? `?t=${raw.assetTime}` : ''
  return { url: `${STORE_ASSETS}${appId}/${raw.file}${time}`, position: toLogoPosition(raw.pinned, raw.widthPct, raw.heightPct) }
}

/** A looked-up logo; `logo` is null when the game has none. */
export interface LogoRecord {
  readonly logo: GameLogo | null
  readonly fetchedAt: Date
}

export function logoDue(record: LogoRecord | undefined, now: Date): boolean {
  return record === undefined || now.getTime() - record.fetchedAt.getTime() > LOGO_MAX_AGE_DAYS * 86_400_000
}

/** Lenient: a broken entry is dropped (and looked up again). */
export function reviveLogoRecord(raw: unknown): LogoRecord | null {
  if (!isRecord(raw) || typeof raw['fetchedAt'] !== 'string') return null
  const fetchedAt = new Date(raw['fetchedAt'])
  if (Number.isNaN(fetchedAt.getTime())) return null
  const logo = raw['logo']
  if (logo === null) return { logo: null, fetchedAt }
  if (!isRecord(logo) || typeof logo['url'] !== 'string' || !logo['url'].startsWith(STORE_ASSETS) || !isRecord(logo['position'])) return null
  const p = logo['position']
  return { logo: { url: logo['url'], position: toLogoPosition(p['pin'], p['widthPct'], p['heightPct']) }, fetchedAt }
}
