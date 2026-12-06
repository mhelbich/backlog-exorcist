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
}

/** What the store said about an app and when. `details` is null when the store doesn't know the app (delisted, test builds). */
export interface StoreRecord {
  readonly fetchedAt: Date
  readonly details: StoreDetails | null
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

/** Whether an app's store data is missing or old enough to fetch again. */
export function isStale(record: StoreRecord | undefined, now: Date, maxAgeDays: number = STORE_DETAILS_MAX_AGE_DAYS): boolean {
  return record === undefined || now.getTime() - record.fetchedAt.getTime() >= maxAgeDays * DAY_MS
}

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
