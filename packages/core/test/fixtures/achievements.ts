/**
 * Achievement responses, shaped like the ones recorded on 2026-12-08 (ADR 0015), with fake data.
 * App IDs match ownedGamesResponse: Warframe (230410) and Portal (400) were played, Ori (1057090) wasn't.
 */
import { TEST_STEAM_ID } from './steam.ts'

/** IPlayerService/GetTopAchievementsForGames with max_achievements=0; games without achievements have no total. */
export const achievementTotalsResponse = {
  response: {
    games: [
      { appid: 230410, total_achievements: 3 },
      { appid: 1057090, total_achievements: 5 },
      { appid: 400, total_achievements: 2 },
      { appid: 999999 },
    ],
  },
}

/** ISteamUserStats/GetPlayerAchievements, l=english. */
export const warframeAchievementsResponse = {
  playerstats: {
    steamID: TEST_STEAM_ID,
    gameName: 'Warframe',
    achievements: [
      { apiname: 'FIRST_STEPS', achieved: 1, unlocktime: 1764000000, name: 'First Steps', description: 'Finish the tutorial' },
      { apiname: 'RANKED_WIN', achieved: 0, unlocktime: 0, name: 'Champion', description: 'Win a ranked PvP match' },
      { apiname: 'THE_END', achieved: 0, unlocktime: 0, name: 'The End', description: 'Reach the end of the story' },
    ],
    success: true,
  },
}

export const portalAchievementsResponse = {
  playerstats: {
    steamID: TEST_STEAM_ID,
    gameName: 'Portal',
    achievements: [
      { apiname: 'CAKE', achieved: 1, unlocktime: 1400000000, name: 'Lie', description: 'Find the cake' },
      { apiname: 'ESCAPE', achieved: 1, unlocktime: 1400000500, name: 'Escape', description: '' },
    ],
    success: true,
  },
}

/** HTTP 400 body for a game without achievements. */
export const noStatsResponse = { playerstats: { error: 'Requested app has no stats', success: false } }

/** ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2: shares come as strings. */
export const warframeGlobalResponse = {
  achievementpercentages: {
    achievements: [
      { name: 'FIRST_STEPS', percent: '80.5' },
      { name: 'THE_END', percent: '12.0' },
      { name: 'RANKED_WIN', percent: '3.2' },
    ],
  },
}

/** HTTP 403 body for a game marked as private in Steam, even with the owner's key (seen 2026-12-08). */
export const privateGameResponse = { playerstats: { error: 'Profile is not public', success: false } }
