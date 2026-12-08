/**
 * Achievement progress per app: totals and timing from ADR 0015, per-game data and sets from the
 * Player service (ADR 0016).
 */

export interface Achievement {
  /** Steam's API name, unique within the game. */
  readonly id: string
  /** The Player service's numeric key; null in records stored before sets. */
  readonly key: number | null
  readonly name: string
  /** May be empty for hidden achievements that are still locked. */
  readonly description: string
  readonly hidden: boolean
  /** The set it belongs to; 0 is the game's default set. */
  readonly setId: number
  /** Retired by the developer: can't be earned anymore, not counted. */
  readonly archived: boolean
  /** Null while locked. */
  readonly unlockedAt: Date | null
  /** Share of all players who have it, 0 to 100; null when unknown. */
  readonly globalPercent: number | null
  /** For achievements that count something ("kill 2000"): how far the user got. Null otherwise. */
  readonly progress: { readonly current: number; readonly max: number } | null
}

export interface AchievementSet {
  readonly id: number
  /** Empty for the default set. */
  readonly name: string
  /** The DLC this set belongs to; null for the base game's sets. */
  readonly dlcAppId: number | null
  readonly archived: boolean
  /** Whether the user can earn it: false for DLC they don't own. */
  readonly achievable: boolean
  readonly completed: boolean
}

/** A game's achievements and sets as GetGameAchievements describes them. */
export interface AchievementSchema {
  /** Changes whenever the schema does; null when Steam sent none. */
  readonly hash: number | null
  readonly sets: readonly Omit<AchievementSet, 'achievable' | 'completed'>[]
  readonly achievements: readonly SchemaAchievement[]
}

export interface SchemaAchievement extends Omit<Achievement, 'unlockedAt' | 'progress'> {
  readonly key: number
  /** Target of a counting achievement; null when it has none. */
  readonly progressMax: number | null
}

/** The user's side, as GetUserAchievements reports it. */
export interface UserAchievements {
  readonly hash: number | null
  /** Unlocked ones, and locked ones with progress. */
  readonly achievements: readonly { readonly key: number; readonly unlockedAt: Date | null; readonly progress: number | null }[]
  readonly sets: readonly { readonly id: number; readonly achievable: boolean; readonly completed: boolean }[]
}

/** An achievement as GetPlayerAchievements reports it; used only to tell private games apart. */
export interface PlayerAchievement {
  readonly id: string
  readonly name: string
  readonly description: string
  readonly unlockedAt: Date | null
}

/** GetPlayerAchievements for one game: the list, no achievements at all, or refused for a game marked private in Steam. */
export type PlayerAchievementsAnswer =
  | { readonly kind: 'list'; readonly achievements: readonly PlayerAchievement[] }
  | { readonly kind: 'none' }
  | { readonly kind: 'private' }

/** What is known about an app's achievements and when it was fetched. */
export interface AchievementRecord {
  /** How many achievements GetTopAchievementsForGames reports; 0 when none. Not always the schema's count. */
  readonly total: number
  /** When the total was last checked. */
  readonly checkedAt: Date
  /** When the list was last fetched; null if it never was (unplayed games need none). */
  readonly fetchedAt: Date | null
  /** `total` at the time of the last fetch: a changed total means the game got new achievements. */
  readonly fetchedTotal: number | null
  /** Schema the list was built from; null for records stored before sets, which are fetched again. */
  readonly schemaHash: number | null
  /** Null until fetched, and for private games. */
  readonly achievements: readonly Achievement[] | null
  /** Empty until fetched. */
  readonly sets: readonly AchievementSet[]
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
 * is missing or from before sets, the total changed since, it was played since, or it's simply old.
 */
export function achievementListDue(record: AchievementRecord | undefined, game: PlayedInfo, now: Date): boolean {
  if (record === undefined || record.total === 0) return false
  if (game.playtimeMinutes === 0 && game.lastPlayedAt === null) return false
  if (record.fetchedAt === null) return true
  // Private games are asked again like any other: when played since, or after a while.
  if (!record.private && (record.achievements === null || record.schemaHash === null)) return true
  if (record.fetchedTotal !== record.total) return true
  if (game.lastPlayedAt !== null && game.lastPlayedAt > record.fetchedAt) return true
  return now.getTime() - record.fetchedAt.getTime() >= ACHIEVEMENT_LIST_MAX_AGE_DAYS * DAY_MS
}

/** Joins the schema with the user's side. Sets the user answer doesn't mention count as achievable. */
export function mergeAchievements(schema: AchievementSchema, user: UserAchievements): { achievements: Achievement[]; sets: AchievementSet[] } {
  const mine = new Map(user.achievements.map((a) => [a.key, a]))
  const setState = new Map(user.sets.map((s) => [s.id, s]))
  const achievements = schema.achievements.map(({ progressMax, ...a }): Achievement => {
    const own = mine.get(a.key)
    return {
      ...a,
      unlockedAt: own?.unlockedAt ?? null,
      progress: progressMax === null ? null : { current: Math.min(progressMax, own?.progress ?? 0), max: progressMax },
    }
  })
  const sets = schema.sets.map((s): AchievementSet => ({
    ...s,
    achievable: setState.get(s.id)?.achievable ?? true,
    completed: setState.get(s.id)?.completed ?? false,
  }))
  return { achievements, sets }
}

/** Whether an achievement counts towards 100%: in an achievable set that isn't archived, and not archived itself. */
export function isCounted(achievement: Pick<Achievement, 'setId' | 'archived'>, sets: readonly AchievementSet[]): boolean {
  if (achievement.archived) return false
  const set = sets.find((s) => s.id === achievement.setId)
  return set === undefined || (set.achievable && !set.archived)
}

/** The set's display name: the default set is the base game. */
export function setName(set: Pick<AchievementSet, 'name' | 'dlcAppId'>): string {
  return set.name !== '' ? set.name : set.dlcAppId === null ? 'Base game' : 'DLC'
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

export interface SetSummary {
  readonly id: number
  readonly name: string
  readonly dlc: boolean
  /** Achievements in it that aren't archived. */
  readonly total: number
  readonly unlocked: number
  /** False for DLC the user doesn't own: not counted towards 100%. */
  readonly achievable: boolean
  readonly archived: boolean
  readonly completed: boolean
}

export interface AchievementSummary {
  /** Achievements that count: in sets the user can earn, not archived. */
  readonly total: number
  /** Null when the game was played but its list wasn't fetched yet, or it's private. */
  readonly unlocked: number | null
  /** Marked as private in Steam, so its progress can't be read. */
  readonly private: boolean
  /** Every counted achievement unlocked. */
  readonly perfect: boolean
  /** Unlocked share of the counted ones, 0 to 100, rounded down so only a perfect game shows 100; null when unknown. */
  readonly percent: number | null
  /** Lowest global share among the counted locked ones: how hard the hardest one left is. */
  readonly rarestLeftPercent: number | null
  /** Counted locked ones that look like they need other players (multiplayer games only). */
  readonly multiplayerLeft: number
  /** Achievements left out of `total`: in DLC the user doesn't own, archived, or in archived sets. */
  readonly notCounted: number
  /** Per set, for games that use more than the default set; empty otherwise. */
  readonly sets: readonly SetSummary[]
  readonly lastUnlockedAt: Date | null
}

/** Null when the game has no achievements, their total was never checked, or none of them count. */
export function summarizeAchievements(
  record: AchievementRecord | undefined,
  game: PlayedInfo,
  multiplayerGame: boolean,
): AchievementSummary | null {
  if (record === undefined || record.total === 0) return null
  const { achievements, sets } = record
  if (achievements === null) {
    const unplayed = game.playtimeMinutes === 0 && game.lastPlayedAt === null && !record.private
    return {
      total: record.total,
      unlocked: unplayed ? 0 : null,
      private: record.private,
      perfect: false,
      percent: unplayed ? 0 : null,
      rarestLeftPercent: null,
      multiplayerLeft: 0,
      notCounted: 0,
      sets: [],
      lastUnlockedAt: null,
    }
  }
  const counted = achievements.filter((a) => isCounted(a, sets))
  if (counted.length === 0) return null
  const locked = counted.filter((a) => a.unlockedAt === null)
  const unlocked = counted.length - locked.length
  const shares = locked.map((a) => a.globalPercent).filter((p) => p !== null)
  const last = Math.max(0, ...achievements.map((a) => a.unlockedAt?.getTime() ?? 0))
  const perfect = locked.length === 0
  const usesSets = sets.some((s) => s.dlcAppId !== null || s.name !== '') && sets.length > 1
  return {
    total: counted.length,
    unlocked,
    private: false,
    perfect,
    percent: perfect ? 100 : Math.min(99, Math.floor((unlocked / counted.length) * 100)),
    rarestLeftPercent: shares.length > 0 ? Math.min(...shares) : null,
    multiplayerLeft: multiplayerGame ? locked.filter(looksMultiplayer).length : 0,
    notCounted: achievements.length - counted.length,
    sets: usesSets ? summarizeSets(achievements, sets) : [],
    lastUnlockedAt: last > 0 ? new Date(last) : null,
  }
}

function summarizeSets(achievements: readonly Achievement[], sets: readonly AchievementSet[]): SetSummary[] {
  return sets
    .map((set): SetSummary => {
      const own = achievements.filter((a) => a.setId === set.id && !a.archived)
      return {
        id: set.id,
        name: setName(set),
        dlc: set.dlcAppId !== null,
        total: own.length,
        unlocked: own.filter((a) => a.unlockedAt !== null).length,
        achievable: set.achievable,
        archived: set.archived,
        completed: set.completed,
      }
    })
    .filter((s) => s.total > 0)
}
