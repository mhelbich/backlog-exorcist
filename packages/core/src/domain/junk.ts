import type { Acquisition } from './ownership.ts'
import type { StoreReview } from './store.ts'

/**
 * How likely a game is junk: not worth keeping in the library, which isn't the same as a bad game
 * (ADR 0018). A sum of weighted signals, each with a reason, so the score can be explained. Only a
 * suggestion: it sorts and filters, it never sets a mark or queues a change. Weights were tuned on
 * the developer's library (docs/steam-integration.md, "Junk score").
 */

export const JUNK_BANDS = ['likely', 'maybe', 'unlikely'] as const
export type JunkBand = (typeof JUNK_BANDS)[number]

/** Scores from these up fall into a band. */
export const JUNK_LIKELY = 45
export const JUNK_MAYBE = 30

export interface JunkReason {
  /** Positive: toward junk; negative: against it. */
  readonly points: number
  readonly text: string
}

export interface JunkScore {
  /** 0 to 100. */
  readonly score: number
  readonly band: JunkBand
  /** Biggest effect first. */
  readonly reasons: readonly JunkReason[]
}

/** What the score looks at; null means unknown, and an unknown signal adds nothing. */
export interface JunkInput {
  readonly playtimeMinutes: number
  readonly lastPlayedAt: Date | null
  /** When it came into the library (Steam client); null before a Steam read. */
  readonly purchasedAt: Date | null
  readonly acquisition: Acquisition | null
  /** The store doesn't know the app anywhere. */
  readonly removedFromStore: boolean
  /** The store page is unlisted (delisted, or only sold in a bundle). */
  readonly unlisted: boolean
  readonly review: StoreReview | null
  readonly metacritic: number | null
  readonly achievementsTotal: number | null
  readonly achievementsUnlocked: number | null
}

const DAY = 24 * 60 * 60 * 1000
const YEAR = 365 * DAY

/** Every weight in one place. */
export const JUNK_WEIGHTS = {
  claimedFree: 20,
  freeToPlayNeverStarted: 10,
  removedFromStore: 20,
  unlistedWeakReviews: 10,
  reviewsBelow50: 25,
  reviewsBelow70: 15,
  reviewsBelow80: 5,
  reviewsAbove90: -15,
  fewReviews: 5,
  metacriticBelow60: 10,
  metacriticAbove85: -10,
  achievementFarm: 15,
  neverPlayedLong: 20,
  neverPlayedUnknownAge: 10,
  neverPlayedRecent: 5,
  triedLongAgo: 25,
  triedRecently: 10,
  played3h: -10,
  played10h: -30,
  playedThisMonth: -20,
} as const

/** Review percentages count from this many reviews; fewer is its own small signal. */
const MIN_REVIEWS = 10
const FEW_REVIEWS = 100
const FARM_UNLOCKED_IN_AN_HOUR = 50
const FARM_TOTAL = 500

export function bandOf(score: number): JunkBand {
  return score >= JUNK_LIKELY ? 'likely' : score >= JUNK_MAYBE ? 'maybe' : 'unlikely'
}

const years = (ms: number) => Math.floor(ms / YEAR)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export function junkScore(g: JunkInput, now: Date): JunkScore {
  const W = JUNK_WEIGHTS
  const reasons: JunkReason[] = []
  const add = (points: number, text: string) => reasons.push({ points, text })
  const rated = g.review !== null && g.review.count >= MIN_REVIEWS ? g.review : null
  const weakReviews = rated === null || rated.percent < 70

  // How it came into the library. For an app the store no longer knows, a free license is ambiguous:
  // it may have been free to play, and that marker is gone with the store entry (Fractured Space).
  if (g.acquisition === 'claimed' && !g.removedFromStore) add(W.claimedFree, 'Claimed for free (a giveaway or promotion)')
  if (g.acquisition === 'free-to-play' && g.playtimeMinutes === 0) add(W.freeToPlayNeverStarted, 'Free to play, never started')

  // The store.
  if (g.removedFromStore) add(W.removedFromStore, 'Removed from the Steam store')
  else if (g.unlisted && weakReviews) add(W.unlistedWeakReviews, 'No longer sold in the store, without strong reviews')

  // What others think.
  if (rated !== null) {
    const p = rated.percent
    const text = `${p}% positive of ${rated.count.toLocaleString('en')} reviews`
    if (p < 50) add(W.reviewsBelow50, text)
    else if (p < 70) add(W.reviewsBelow70, text)
    else if (p < 80) add(W.reviewsBelow80, text)
    else if (p >= 90 && rated.count >= 50) add(W.reviewsAbove90, text)
  }
  if (g.review !== null && g.review.count < FEW_REVIEWS) add(W.fewReviews, `Only ${plural(g.review.count, 'review')}`)
  if (g.metacritic !== null) {
    if (g.metacritic < 60) add(W.metacriticBelow60, `Metacritic ${g.metacritic}`)
    else if (g.metacritic >= 85) add(W.metacriticAbove85, `Metacritic ${g.metacritic}`)
  }
  const unlocked = g.achievementsUnlocked ?? 0
  const total = g.achievementsTotal ?? 0
  const quickUnlocks = unlocked >= FARM_UNLOCKED_IN_AN_HOUR && g.playtimeMinutes < 60
  const manyForItsSize = total >= FARM_TOTAL && (g.review === null || g.review.count < total)
  if (quickUnlocks || manyForItsSize) {
    add(W.achievementFarm, quickUnlocks ? `Achievement farm: ${unlocked} unlocked in under an hour` : `Achievement farm: ${total.toLocaleString('en')} achievements`)
  }

  // What you did with it.
  const minutes = g.playtimeMinutes
  if (minutes === 0) {
    const owned = g.purchasedAt === null ? null : now.getTime() - g.purchasedAt.getTime()
    if (owned === null) add(W.neverPlayedUnknownAge, 'Never played')
    else if (owned >= 2 * YEAR) add(W.neverPlayedLong, `Never played in ${plural(years(owned), 'year')}`)
    else add(W.neverPlayedRecent, 'Never played, got it recently')
  } else if (minutes < 60) {
    const since = g.lastPlayedAt === null ? null : now.getTime() - g.lastPlayedAt.getTime()
    if (since !== null && since >= 2 * YEAR) add(W.triedLongAgo, `Tried for ${plural(minutes, 'minute')}, ${plural(years(since), 'year')} ago`)
    else add(W.triedRecently, `Played only ${plural(minutes, 'minute')}`)
  } else if (minutes >= 600) {
    add(W.played10h, `${Math.round(minutes / 60)} hours played`)
  } else if (minutes >= 180) {
    add(W.played3h, `${Math.round(minutes / 60)} hours played`)
  }
  if (g.lastPlayedAt !== null && now.getTime() - g.lastPlayedAt.getTime() < 30 * DAY) add(W.playedThisMonth, 'Played in the last 30 days')

  const score = Math.max(0, Math.min(100, reasons.reduce((sum, r) => sum + r.points, 0)))
  reasons.sort((a, b) => Math.abs(b.points) - Math.abs(a.points))
  return { score, band: bandOf(score), reasons }
}
