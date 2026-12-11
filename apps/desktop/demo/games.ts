/**
 * The demo library: well-known games, so screenshots look real. Store data (art, tags, reviews,
 * prices, achievement lists) is captured once from Steam's public store (`pnpm demo:capture`,
 * written to capture.json); everything here is the made-up user's side.
 *
 * Junk examples are delisted or poorly received games from big publishers, or games a giveaway
 * put in the library that the user never touched, so no small developer's game is shown as junk.
 */

export type DemoAcquisition = 'paid' | 'claimed' | 'free-to-play' | 'family'
export type DemoStatus = 'Playing' | 'Play next' | 'On hold' | 'Completed' | 'Dropped'

export interface DemoGame {
  readonly appId: number
  /** Only for the client's list; the store's name wins once captured. */
  readonly name: string
  readonly hours: number
  /** Days since last played; null: never. */
  readonly lastPlayedDaysAgo: number | null
  /** Days since it came into the library. */
  readonly addedDaysAgo: number
  readonly acquisition: DemoAcquisition
  readonly mark?: 'keep' | 'junk'
  readonly status?: DemoStatus
  readonly hidden?: boolean
  readonly favorite?: boolean
  readonly collections?: readonly string[]
  /** Share of achievements unlocked, most common first; 1 for 100%. */
  readonly achieved?: number
}

const Y = 365

export const DEMO_GAMES: readonly DemoGame[] = [
  // Played a lot, kept
  { appId: 1145360, name: 'Hades', hours: 92, lastPlayedDaysAgo: 40, addedDaysAgo: 4 * Y, acquisition: 'paid', mark: 'keep', status: 'Completed', favorite: true, achieved: 1 },
  { appId: 367520, name: 'Hollow Knight', hours: 61, lastPlayedDaysAgo: 300, addedDaysAgo: 6 * Y, acquisition: 'paid', mark: 'keep', status: 'Completed', favorite: true, achieved: 0.86 },
  { appId: 413150, name: 'Stardew Valley', hours: 148, lastPlayedDaysAgo: 12, addedDaysAgo: 7 * Y, acquisition: 'paid', mark: 'keep', status: 'Playing', favorite: true, collections: ['Couch games'], achieved: 0.73 },
  { appId: 753640, name: 'Outer Wilds', hours: 24, lastPlayedDaysAgo: 500, addedDaysAgo: 4 * Y, acquisition: 'paid', mark: 'keep', status: 'Completed', achieved: 0.82 },
  { appId: 632470, name: 'Disco Elysium - The Final Cut', hours: 38, lastPlayedDaysAgo: 700, addedDaysAgo: 5 * Y, acquisition: 'paid', mark: 'keep', status: 'Completed', achieved: 0.64 },
  { appId: 620, name: 'Portal 2', hours: 19, lastPlayedDaysAgo: 2000, addedDaysAgo: 12 * Y, acquisition: 'paid', mark: 'keep', status: 'Completed', achieved: 0.59 },
  { appId: 1086940, name: "Baldur's Gate 3", hours: 131, lastPlayedDaysAgo: 3, addedDaysAgo: 2 * Y, acquisition: 'paid', mark: 'keep', status: 'Playing', achieved: 0.41 },
  { appId: 646570, name: 'Slay the Spire', hours: 210, lastPlayedDaysAgo: 25, addedDaysAgo: 6 * Y, acquisition: 'paid', mark: 'keep', favorite: true, achieved: 0.97 },
  { appId: 105600, name: 'Terraria', hours: 77, lastPlayedDaysAgo: 900, addedDaysAgo: 10 * Y, acquisition: 'paid', mark: 'keep', status: 'On hold', achieved: 0.38 },
  { appId: 2379780, name: 'Balatro', hours: 56, lastPlayedDaysAgo: 1, addedDaysAgo: 1 * Y, acquisition: 'paid', mark: 'keep', status: 'Playing', achieved: 0.91 },
  { appId: 1794680, name: 'Vampire Survivors', hours: 34, lastPlayedDaysAgo: 400, addedDaysAgo: 3 * Y, acquisition: 'paid', mark: 'keep', status: 'Completed', achieved: 1 },
  { appId: 548430, name: 'Deep Rock Galactic', hours: 88, lastPlayedDaysAgo: 60, addedDaysAgo: 5 * Y, acquisition: 'paid', mark: 'keep', collections: ['Co-op'], achieved: 0.52 },
  { appId: 550, name: 'Left 4 Dead 2', hours: 45, lastPlayedDaysAgo: 1500, addedDaysAgo: 13 * Y, acquisition: 'paid', mark: 'keep', collections: ['Co-op'], achieved: 0.48 },
  { appId: 440, name: 'Team Fortress 2', hours: 312, lastPlayedDaysAgo: 2500, addedDaysAgo: 14 * Y, acquisition: 'free-to-play', mark: 'keep', achieved: 0.22 },
  { appId: 294100, name: 'RimWorld', hours: 260, lastPlayedDaysAgo: 150, addedDaysAgo: 7 * Y, acquisition: 'paid', mark: 'keep', status: 'On hold' },
  { appId: 427520, name: 'Factorio', hours: 175, lastPlayedDaysAgo: 90, addedDaysAgo: 6 * Y, acquisition: 'paid', mark: 'keep', status: 'On hold', achieved: 0.44 },

  // Not marked yet: what triage goes through
  { appId: 1030300, name: 'Hollow Knight: Silksong', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 90, acquisition: 'paid', status: 'Play next' },
  { appId: 504230, name: 'Celeste', hours: 6, lastPlayedDaysAgo: 1200, addedDaysAgo: 5 * Y, acquisition: 'paid', status: 'Play next', collections: ['Couch games'], achieved: 0.18 },
  { appId: 1092790, name: 'Inscryption', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 2 * Y, acquisition: 'paid', status: 'Play next' },
  { appId: 653530, name: 'Return of the Obra Dinn', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 4 * Y, acquisition: 'paid' },
  { appId: 553420, name: 'TUNIC', hours: 3, lastPlayedDaysAgo: 600, addedDaysAgo: 3 * Y, acquisition: 'paid', achieved: 0.12 },
  { appId: 264710, name: 'Subnautica', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 4 * Y, acquisition: 'claimed' },
  { appId: 1245620, name: 'ELDEN RING', hours: 14, lastPlayedDaysAgo: 800, addedDaysAgo: 3 * Y, acquisition: 'paid', status: 'Dropped', achieved: 0.17 },
  { appId: 292030, name: 'The Witcher 3: Wild Hunt — Remastered', hours: 2, lastPlayedDaysAgo: 1600, addedDaysAgo: 8 * Y, acquisition: 'paid', achieved: 0.03 },
  { appId: 1091500, name: 'Cyberpunk 2077', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 2 * Y, acquisition: 'family' },
  { appId: 588650, name: 'Dead Cells', hours: 0.5, lastPlayedDaysAgo: 1100, addedDaysAgo: 5 * Y, acquisition: 'family', achieved: 0.02 },
  { appId: 881100, name: 'Noita', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 3 * Y, acquisition: 'paid' },
  { appId: 590380, name: 'Into the Breach', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 3 * Y, acquisition: 'claimed' },
  { appId: 383870, name: 'Firewatch', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 6 * Y, acquisition: 'claimed' },
  { appId: 501300, name: 'What Remains of Edith Finch', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 5 * Y, acquisition: 'claimed' },
  { appId: 1055540, name: 'A Short Hike', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 30, acquisition: 'paid' },
  { appId: 730, name: 'Counter-Strike 2', hours: 0.3, lastPlayedDaysAgo: 900, addedDaysAgo: 9 * Y, acquisition: 'free-to-play' },
  { appId: 570, name: 'Dota 2', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 9 * Y, acquisition: 'free-to-play' },

  // Junk material: delisted, poorly received, or never touched
  { appId: 50300, name: 'Spec Ops: The Line', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 9 * Y, acquisition: 'claimed' },
  { appId: 1293830, name: 'Forza Horizon 4', hours: 0.7, lastPlayedDaysAgo: 1400, addedDaysAgo: 5 * Y, acquisition: 'paid' },
  { appId: 310380, name: 'Fractured Space', hours: 0.7, lastPlayedDaysAgo: 3300, addedDaysAgo: 9 * Y, acquisition: 'free-to-play' },
  { appId: 1665460, name: 'eFootball™', hours: 0.2, lastPlayedDaysAgo: 1400, addedDaysAgo: 4 * Y, acquisition: 'free-to-play', mark: 'junk', hidden: true },
  { appId: 1272080, name: 'PAYDAY 3', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 2 * Y, acquisition: 'claimed' },
  { appId: 1294810, name: 'Redfall', hours: 0.4, lastPlayedDaysAgo: 900, addedDaysAgo: 3 * Y, acquisition: 'claimed', mark: 'junk' },
  { appId: 1517290, name: 'Battlefield™ 2042', hours: 1.5, lastPlayedDaysAgo: 1000, addedDaysAgo: 4 * Y, acquisition: 'claimed' },
  { appId: 2443720, name: 'Concord™', hours: 0, lastPlayedDaysAgo: null, addedDaysAgo: 2 * Y, acquisition: 'paid' },
  { appId: 997070, name: "Marvel's Avengers - The Definitive Edition", hours: 0.3, lastPlayedDaysAgo: 1500, addedDaysAgo: 4 * Y, acquisition: 'paid', mark: 'junk', hidden: true },
]

/** Apps the client lists that aren't games to triage (tools). */
export const DEMO_CLIENT_APPS = [
  { appId: 228980, name: 'Steamworks Common Redistributables', appType: 4 },
  { appId: 243750, name: 'Source SDK Base 2013 Multiplayer', appType: 4 },
] as const

/** Collections the made-up user has in Steam besides the status group. */
export const DEMO_COLLECTIONS = ['Co-op', 'Couch games'] as const

/** The store country the demo client reports (prices in US dollars). */
export const DEMO_COUNTRY = 'US'

/** Metacritic scores (PC) the Steam client would show; games without one are left out, like in Steam. */
export const DEMO_METACRITIC: Readonly<Record<number, number>> = {
  1145360: 93, 367520: 87, 413150: 89, 753640: 85, 632470: 97, 620: 95, 1086940: 96, 646570: 89,
  105600: 83, 2379780: 90, 548430: 85, 550: 89, 440: 92, 294100: 87, 427520: 90, 504230: 88,
  1092790: 85, 653530: 89, 553420: 85, 264710: 87, 1245620: 94, 292030: 93, 1091500: 86, 588650: 89,
  590380: 90, 383870: 81, 501300: 88, 570: 90, 50300: 76, 1293830: 92, 1294810: 56, 1517290: 68,
  1272080: 66, 997070: 70,
}

/** Installed games and their size in GB. */
export const DEMO_INSTALLED: Readonly<Record<number, number>> = {
  413150: 0.6, 1086940: 128, 646570: 1.1, 2379780: 0.2, 548430: 4.1, 1030300: 7.6, 504230: 1.2, 1145360: 15,
}
