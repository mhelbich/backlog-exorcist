/** Store data for an app from IStoreBrowseService/GetItems, kept per app with its fetch time. */

export interface StoreReview {
  /** Share of positive reviews, 0 to 100. */
  readonly percent: number
  readonly count: number
  /** Steam's 1 to 9 scale (9 = Overwhelmingly Positive); 0 when there are too few reviews. */
  readonly score: number
  /** Steam's wording, e.g. "Very Positive". */
  readonly label: string
}

export interface StoreTag {
  readonly id: number
  /** Votes by players; tags come sorted by weight, highest first. */
  readonly weight: number
}

/**
 * Today's price of the cheapest way to buy the game alone, for one store country. Amounts are in
 * the currency's smallest unit; the store sends no currency code, only formatted strings.
 */
export interface StorePrice {
  /** The country the store was asked for, e.g. `DE`. */
  readonly country: string
  readonly finalCents: number
  readonly formatted: string
  /** Without the current discount; null when there's none. */
  readonly originalCents: number | null
  readonly formattedOriginal: string | null
  readonly discountPct: number
}

/** The regular price: without a discount that runs right now. */
export const regularCents = (price: StorePrice) => price.originalCents ?? price.finalCents

/**
 * An amount in the style of a store price (`4,99€`, `$4.99`, `22,99 zł`): its symbol, spacing and
 * separators, since the store sends no currency code. Null when the template has no number.
 */
export function formatPriceLike(template: string, cents: number): string | null {
  // \s covers the no-break spaces some currencies use between digits.
  const match = /^(\D*?)(\d[\d.,\s]*\d|\d)(\D*)$/u.exec(template.trim())
  if (!match) return null
  const [, prefix = '', number = '', suffix = ''] = match
  const decimal = /([.,])\d{2}$/.exec(number)?.[1] ?? null
  const group = decimal === ',' ? '.' : ','
  const whole = Math.floor(Math.abs(cents) / 100)
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, group)
  const fraction = decimal === null ? '' : `${decimal}${String(Math.abs(cents) % 100).padStart(2, '0')}`
  return `${cents < 0 ? '-' : ''}${prefix}${grouped}${fraction}${suffix}`
}

export interface StoreDetails {
  /** At most STORE_TAG_COUNT, highest weight first. */
  readonly tags: readonly StoreTag[]
  /** Category IDs (player modes, features, controller support); names are in StoreNames. */
  readonly categories: readonly number[]
  /** All languages; null when the store shows no review summary. */
  readonly review: StoreReview | null
  readonly developers: readonly string[]
  readonly publishers: readonly string[]
  readonly releasedAt: Date | null
  readonly free: boolean
  readonly description: string | null
  /** Null when it isn't for sale on its own (free, delisted, bundles only); absent in data fetched before prices. */
  readonly price?: StorePrice | null
  /**
   * The store page is unlisted: no longer sold (delisted), or only as part of a bundle. Absent in
   * data fetched before it was read.
   */
  readonly unlisted?: boolean
  /** Not sold in the store country: the details come from the US store, and there's no price. */
  readonly regionBlocked?: boolean
}

/** Screenshots and short trailer previews from the store, to see what a game looks like. */
export interface StoreMedia {
  /** In the store's order. */
  readonly screenshots: readonly { readonly thumb: string; readonly full: string }[]
  /**
   * Microtrailers: short silent previews a video element plays as is. The full trailers are only
   * DASH or HLS streams, which the webview can't play without a player library.
   */
  readonly trailers: readonly { readonly name: string; readonly poster: string | null; readonly webm: string | null; readonly mp4: string | null }[]
}

/** What the store said about an app and when. `details` is null when the store doesn't know the app (delisted, test builds). */
export interface StoreRecord {
  readonly fetchedAt: Date
  readonly details: StoreDetails | null
  /**
   * The lookup also asked the US store for apps blocked in the store country, so null details mean
   * the store doesn't know the app anywhere. Absent in records from before that check.
   */
  readonly regionChecked?: boolean
}

export type StoreRecords = ReadonlyMap<number, StoreRecord>

/** Steam's category types, as GetStoreCategories reports them. */
export const CATEGORY_TYPE = {
  playerMode: 1,
  feature: 2,
  controller: 3,
} as const

export interface StoreCategory {
  readonly name: string
  readonly type: number
}

/** Display names for tag and category IDs, which change rarely. */
export interface StoreNames {
  readonly fetchedAt: Date
  readonly tags: ReadonlyMap<number, string>
  readonly categories: ReadonlyMap<number, StoreCategory>
}

/** Tags asked for per app; the store sends them sorted by weight. */
export const STORE_TAG_COUNT = 20
/** Store records older than this are fetched again: reviews and tags drift. */
export const STORE_DETAILS_MAX_AGE_DAYS = 7
/** Tag and category names older than this are fetched again, and also as soon as an ID has no name. */
export const STORE_NAMES_MAX_AGE_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Whether an app's store data is missing or old enough to fetch again; also when it was fetched
 * before prices and the unlisted flag, or its price is for another store country than `country`.
 */
export function isStale(record: StoreRecord | undefined, now: Date, maxAgeDays: number = STORE_DETAILS_MAX_AGE_DAYS, country?: string): boolean {
  if (record === undefined || now.getTime() - record.fetchedAt.getTime() >= maxAgeDays * DAY_MS) return true
  // Unknown before the region check: maybe only blocked in the store country.
  if (record.details === null && record.regionChecked !== true) return true
  const price = record.details?.price
  if (record.details !== null && (price === undefined || record.details.unlisted === undefined)) return true
  return country !== undefined && price != null && price.country !== country
}

/**
 * No longer in the store: its page is unlisted, or the store doesn't know the app at all (removed,
 * or blocked in the store country). False while nothing was fetched.
 */
export function isDelisted(record: StoreRecord | undefined): boolean {
  return record !== undefined && (record.details === null || record.details.unlisted === true)
}

/** Two capital letters, as Steam's store wants them. */
export const isCountryCode = (value: unknown): value is string => typeof value === 'string' && /^[A-Z]{2}$/.test(value)
/** The store country when the Steam client didn't say. */
export const DEFAULT_STORE_COUNTRY = 'US'

/**
 * Whether the names should be fetched again: never fetched, too old, or an ID in the records has no name.
 * An ID without a name is asked about at most once a day, in case the store's list simply lacks it.
 */
export function namesNeeded(names: StoreNames | null, records: StoreRecords, now: Date): boolean {
  if (names === null) return true
  const age = now.getTime() - names.fetchedAt.getTime()
  if (age >= STORE_NAMES_MAX_AGE_DAYS * DAY_MS) return true
  if (age < DAY_MS) return false
  for (const { details } of records.values()) {
    if (details === null) continue
    if (details.tags.some((t) => !names.tags.has(t.id))) return true
    if (details.categories.some((id) => !names.categories.has(id))) return true
  }
  return false
}
