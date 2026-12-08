import { statusesOf, type Acquisition, type AchievementSummary, type AppKind, type JunkScore, type LibraryEntry, type Mark, type PlaytimeBucket, type ResolvedStatus, type StorePrice, type StoreReview } from '@backlog-exorcist/core'

/** One library table row: a library entry with its queued Steam changes, flattened for display. */
export interface Row {
  appId: number
  name: string
  headerUrl: string
  playtimeMinutes: number
  lastPlayedAt: number | null
  bucket: PlaytimeBucket
  mark: Mark | null
  /** null until Steam was read, or when Steam doesn't know the app. */
  kind: AppKind | null
  hidden: boolean
  inLibrary: boolean
  collections: readonly string[]
  shared: boolean
  triage: boolean
  /** Queued, not yet in Steam: true will hide, false will unhide. */
  pendingHidden: boolean | null
  pendingAdd: readonly string[]
  pendingRemove: readonly string[]
  /** Store tags, the most voted first; empty until store data was fetched. */
  tags: readonly string[]
  review: StoreReview | null
  /** From the Steam client; null until Steam was read, or when it lists no score. */
  metacritic: number | null
  /** Null when the game has no achievements or they weren't checked yet. */
  achievements: AchievementSummary | null
  /** Status keys (ADR 0017), queued changes included: none, one, or several when Steam has it in more than one. */
  statuses: readonly string[]
  /** How it was obtained (license flags); null until checked. */
  acquisition: Acquisition | null
  /** Today's store price; null when not for sale on its own or not fetched yet. */
  price: StorePrice | null
  /** No longer in the Steam store (unlisted, or unknown to the store). */
  delisted: boolean
  /** Not sold in the store country (sold elsewhere). */
  regionBlocked: boolean
  /** How likely it is junk (ADR 0018); null for marked games and apps outside triage. */
  junk: JunkScore | null
}

export interface PendingForApp {
  hidden: boolean | null
  add: readonly string[]
  remove: readonly string[]
}

export function toRow(e: LibraryEntry, pending: PendingForApp | undefined, statuses: readonly ResolvedStatus[]): Row {
  const collections = e.steam?.collections ?? []
  const membership = { collections, pendingAdd: pending?.add ?? [], pendingRemove: pending?.remove ?? [] }
  return {
    appId: e.game.appId,
    name: e.game.name,
    headerUrl: e.images.header,
    playtimeMinutes: e.game.playtimeMinutes,
    lastPlayedAt: e.game.lastPlayedAt?.getTime() ?? null,
    bucket: e.bucket,
    mark: e.mark,
    kind: e.steam?.kind ?? null,
    hidden: e.steam?.hidden ?? false,
    inLibrary: e.steam?.inLibrary ?? true,
    collections,
    shared: e.steam?.sharedBy != null,
    triage: e.triage,
    pendingHidden: pending?.hidden ?? null,
    pendingAdd: pending?.add ?? [],
    pendingRemove: pending?.remove ?? [],
    tags: e.store?.tags ?? [],
    review: e.store?.review ?? null,
    metacritic: e.steam?.metacriticScore ?? null,
    achievements: e.achievements,
    statuses: statusesOf(membership, statuses),
    acquisition: e.acquisition,
    price: e.store?.price ?? null,
    delisted: e.delisted,
    regionBlocked: e.store?.regionBlocked ?? false,
    junk: e.junk,
  }
}

export const hasPendingChanges = (row: Row) => row.pendingHidden !== null || row.pendingAdd.length > 0 || row.pendingRemove.length > 0

/** Started, not perfect, and at least 80% done: the games worth finishing. */
export const isAlmostPerfect = (row: Row) => {
  const a = row.achievements
  return a !== null && !a.perfect && !a.private && (a.unlocked ?? 0) > 0 && (a.percent ?? 0) >= 80
}
