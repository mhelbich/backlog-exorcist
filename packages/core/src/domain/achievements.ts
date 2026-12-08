/** Achievement progress per app from the Web API (ADR 0015). */

export interface Achievement {
  /** Steam's API name, unique within the game. */
  readonly id: string
  readonly name: string
  /** May be empty for hidden achievements that are still locked. */
  readonly description: string
  /** Null while locked. */
  readonly unlockedAt: Date | null
  /** Share of all players who have it, 0 to 100; null when unknown. */
  readonly globalPercent: number | null
}

/** An achievement as GetPlayerAchievements reports it, before the global shares are added. */
export type PlayerAchievement = Omit<Achievement, 'globalPercent'>

/** GetPlayerAchievements for one game: the list, no achievements at all, or refused for a game marked private in Steam. */
export type PlayerAchievementsAnswer =
  | { readonly kind: 'list'; readonly achievements: readonly PlayerAchievement[] }
  | { readonly kind: 'none' }
  | { readonly kind: 'private' }

/** What is known about an app's achievements and when it was fetched. */
export interface AchievementRecord {
  /** How many achievements the game has; 0 when none. */
  readonly total: number
  /** When the total was last checked. */
  readonly checkedAt: Date
  /** When the list was last fetched; null if it never was (unplayed games need none). */
  readonly fetchedAt: Date | null
  /** The user's achievements with unlock times and global shares; null until fetched, and for private games. */
  readonly achievements: readonly Achievement[] | null
  /** Marked as private in Steam: the Web API refuses its achievements, even with the owner's key. */
  readonly private: boolean
}

export type AchievementRecords = ReadonlyMap<number, AchievementRecord>

/** Totals are checked again after this long (one cheap request per 100 games). */
export const ACHIEVEMENT_TOTALS_MAX_AGE_DAYS = 1
/** A played game's list is fetched again after this long, even unplayed since: global shares drift. */
export const ACHIEVEMENT_LIST_MAX_AGE_DAYS = 30

const DAY_MS = 24 * 60 * 60 * 1000

/** Whether the game's total should be checked (again). */
export function achievementTotalDue(record: AchievementRecord | undefined, now: Date): boolean {
  return record === undefined || now.getTime() - record.checkedAt.getTime() >= ACHIEVEMENT_TOTALS_MAX_AGE_DAYS * DAY_MS
}

export interface PlayedInfo {
  readonly playtimeMinutes: number
  readonly lastPlayedAt: Date | null
}

/**
 * Whether the game's list should be fetched (again): it has achievements, was played, and the list
 * is missing, older than the last session, out of step with the total, or simply old.
 */
export function achievementListDue(record: AchievementRecord | undefined, game: PlayedInfo, now: Date): boolean {
  if (record === undefined || record.total === 0) return false
  if (game.playtimeMinutes === 0 && game.lastPlayedAt === null) return false
  if (record.fetchedAt === null || (record.achievements === null && !record.private)) return true
  // Private games are asked again like any other: when played since, or after a while.
  if (record.achievements !== null && record.achievements.length !== record.total) return true
  if (game.lastPlayedAt !== null && game.lastPlayedAt > record.fetchedAt) return true
  return now.getTime() - record.fetchedAt.getTime() >= ACHIEVEMENT_LIST_MAX_AGE_DAYS * DAY_MS
}

/**
 * Words that suggest an achievement needs other players. A heuristic: only counted for games the
 * store lists with a multiplayer mode (see `isMultiplayerMode`).
 */
const MULTIPLAYER_WORDS =
  /\b(multi-?player|online|pvp|ranked|matchmaking|match(es)? (against|with)|co-?op(erative)?|versus|lobby|other players?|with (a )?friends?|teammates?|squadmates?|clan|guild|leaderboards?)\b/i

export function looksMultiplayer(achievement: Pick<Achievement, 'name' | 'description'>): boolean {
  return MULTIPLAYER_WORDS.test(`${achievement.name} ${achievement.description}`)
}

/** Store player modes that involve other players: Multi-player, Online PvP, Co-op, MMO and the like. */
export function isMultiplayerMode(mode: string): boolean {
  return /multi|pvp|co-?op|mmo/i.test(mode)
}

export interface AchievementSummary {
  readonly total: number
  /** Null when the game was played but its list wasn't fetched yet, or it's private. */
  readonly unlocked: number | null
  /** Marked as private in Steam, so its progress can't be read. */
  readonly private: boolean
  /** Every achievement unlocked. */
  readonly perfect: boolean
  /** Unlocked share, 0 to 100, rounded down so only a perfect game shows 100; null when unknown. */
  readonly percent: number | null
  /** Lowest global share among the locked ones: how hard the hardest one left is. */
  readonly rarestLeftPercent: number | null
  /** Locked ones that look like they need other players (multiplayer games only). */
  readonly multiplayerLeft: number
  readonly lastUnlockedAt: Date | null
}

/** Null when the game has no achievements or their total was never checked. */
export function summarizeAchievements(
  record: AchievementRecord | undefined,
  game: PlayedInfo,
  multiplayerGame: boolean,
): AchievementSummary | null {
  if (record === undefined || record.total === 0) return null
  const { total, achievements } = record
  if (achievements === null) {
    const unplayed = game.playtimeMinutes === 0 && game.lastPlayedAt === null && !record.private
    return {
      total,
      unlocked: unplayed ? 0 : null,
      private: record.private,
      perfect: false,
      percent: unplayed ? 0 : null,
      rarestLeftPercent: null,
      multiplayerLeft: 0,
      lastUnlockedAt: null,
    }
  }
  const locked = achievements.filter((a) => a.unlockedAt === null)
  const unlocked = achievements.length - locked.length
  const shares = locked.map((a) => a.globalPercent).filter((p) => p !== null)
  const times = achievements.map((a) => a.unlockedAt?.getTime() ?? 0)
  const last = Math.max(0, ...times)
  const perfect = achievements.length > 0 && locked.length === 0
  return {
    total,
    unlocked,
    private: false,
    perfect,
    percent: perfect ? 100 : Math.min(99, Math.floor((unlocked / Math.max(total, achievements.length)) * 100)),
    rarestLeftPercent: shares.length > 0 ? Math.min(...shares) : null,
    multiplayerLeft: multiplayerGame ? locked.filter(looksMultiplayer).length : 0,
    lastUnlockedAt: last > 0 ? new Date(last) : null,
  }
}
