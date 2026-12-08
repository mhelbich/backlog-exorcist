/**
 * Achievement responses, shaped like the ones recorded on 2026-12-08 (ADR 0015, 0016), with fake data.
 * App IDs match ownedGamesResponse: Warframe (230410) and Portal (400) were played, Ori (1057090) wasn't.
 */
import { TEST_STEAM_ID } from './steam.ts'

/** IPlayerService/GetTopAchievementsForGames with max_achievements=0; games without achievements have no total. */
export const achievementTotalsResponse = {
  response: {
    games: [
      { appid: 230410, total_achievements: 4 },
      { appid: 1057090, total_achievements: 5 },
      { appid: 400, total_achievements: 2 },
      { appid: 999999 },
    ],
  },
}

/** IPlayerService/GetGameAchievements: a base set and a DLC set, like Brotato and Outer Wilds. */
export const warframeSchemaResponse = {
  response: {
    achievements: [
      { internal_name: 'FIRST_STEPS', localized_name: 'First Steps', localized_desc: 'Finish the tutorial', hidden: false, player_percent_unlocked: '80.5', internal_key: 1024, min_progress_int: 0, max_progress_int: 0, groupid: 0, archived: false, progress_type: 0 },
      { internal_name: 'RANKED_WIN', localized_name: 'Champion', localized_desc: 'Win a ranked PvP match', hidden: false, player_percent_unlocked: '3.2', internal_key: 1025, min_progress_int: 0, max_progress_int: 0, groupid: 0, archived: false, progress_type: 0 },
      { internal_name: 'THE_END', localized_name: 'The End', localized_desc: 'Clear 100 missions', hidden: false, player_percent_unlocked: '12.0', internal_key: 1026, min_progress_int: 0, max_progress_int: 100, groupid: 0, archived: false, progress_type: 1 },
      { internal_name: 'OLD_EVENT', localized_name: 'Old Event', localized_desc: 'Take part in a past event', hidden: false, player_percent_unlocked: '1.0', internal_key: 1027, min_progress_int: 0, max_progress_int: 0, groupid: 0, archived: true, progress_type: 0 },
      { internal_name: 'DLC_WIN', localized_name: 'Dreamer', localized_desc: 'Finish the expansion', hidden: true, player_percent_unlocked: '9.9', internal_key: 1280, min_progress_int: 0, max_progress_int: 0, groupid: 1, archived: false, progress_type: 0 },
    ],
    schema_version: 7,
    groups: [
      { groupid: 0, localized_name: '', dlcappid: 0, archived: false, developeronly: false, order: 0, ispublic: true, total_achievements: 4, completion_achievements: 3 },
      { groupid: 1, localized_name: 'The Expansion', dlcappid: 2000001, archived: false, developeronly: false, order: 0, ispublic: true, total_achievements: 1, completion_achievements: 1 },
    ],
    schema_hash: 1111,
  },
}

/** IPlayerService/GetUserAchievements: the DLC set isn't achievable (not owned); THE_END counts up. */
export const warframeUserResponse = {
  response: {
    achievements: [
      { internal_key: 1024, unlocked: true, unlock_time: 1764000000 },
      { internal_key: 1026, unlocked: false, unlock_time: 0, progress_int: 40 },
    ],
    schema_version: 7,
    schema_hash: 1111,
    groups: [
      { groupid: 0, is_achievable: true, completed_achievements: 1, is_completed: false, time_completed: 0 },
      { groupid: 1, is_achievable: false, completed_achievements: 0, is_completed: false, time_completed: 0 },
    ],
  },
}

/** A game without sets: one default group. */
export const portalSchemaResponse = {
  response: {
    achievements: [
      { internal_name: 'CAKE', localized_name: 'Lie', localized_desc: 'Find the cake', hidden: false, player_percent_unlocked: '60.0', internal_key: 1, groupid: 0, archived: false },
      { internal_name: 'ESCAPE', localized_name: 'Escape', localized_desc: '', hidden: true, player_percent_unlocked: '40.0', internal_key: 2, groupid: 0, archived: false },
    ],
    groups: [{ groupid: 0, localized_name: '', dlcappid: 0, archived: false, developeronly: false, ispublic: true, total_achievements: 2, completion_achievements: 2 }],
    schema_hash: 2222,
  },
}

export const portalUserResponse = {
  response: {
    achievements: [
      { internal_key: 1, unlocked: true, unlock_time: 1400000000 },
      { internal_key: 2, unlocked: true, unlock_time: 1400000500 },
    ],
    schema_hash: 2222,
    groups: [{ groupid: 0, is_achievable: true, completed_achievements: 2, is_completed: true, time_completed: 1400000500 }],
  },
}

/** A game marked private, and a played game with nothing unlocked, both answer like this (2026-12-08). */
export const nothingUnlockedUserResponse = {
  response: { schema_version: 11, schema_hash: 3333, groups: [{ groupid: 0, is_achievable: true, completed_achievements: 0, is_completed: false, time_completed: 0 }] },
}

/** A game without achievements, for both Player service calls. */
export const noAchievementsResponse = { response: {} }

/** ISteamUserStats/GetPlayerAchievements, HTTP 400 body for a game without achievements. */
export const noStatsResponse = { playerstats: { error: 'Requested app has no stats', success: false } }

/** HTTP 403 body for a game marked as private in Steam, even with the owner's key (seen 2026-12-08). */
export const privateGameResponse = { playerstats: { error: 'Profile is not public', success: false } }

/** ISteamUserStats/GetPlayerAchievements for a played game with nothing unlocked yet. */
export const nothingUnlockedPlayerResponse = {
  playerstats: {
    steamID: TEST_STEAM_ID,
    gameName: 'Portal',
    achievements: [{ apiname: 'CAKE', achieved: 0, unlocktime: 0, name: 'Lie', description: 'Find the cake' }],
    success: true,
  },
}
