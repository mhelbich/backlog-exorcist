/**
 * Response shapes recorded from the Steam Web API (trimmed, IDs and names anonymized where personal).
 * Never put a real API key in fixtures.
 */

export const TEST_STEAM_ID = '76561198000000001'
export const TEST_KEY = 'TESTKEY0000000000000000000000000'

export const ownedGamesResponse = {
  response: {
    game_count: 4,
    games: [
      {
        appid: 230410,
        name: 'Warframe',
        playtime_forever: 254640,
        playtime_2weeks: 300,
        img_icon_url: '6e2d6ac39ab1b6be2e2aa4d1e1e0d8f2ab3c2f1a',
        rtime_last_played: 1764800000,
        has_community_visible_stats: true,
      },
      {
        appid: 1057090,
        name: 'Ori and the Will of the Wisps',
        playtime_forever: 0,
        img_icon_url: 'a1b2c3',
        rtime_last_played: 0,
      },
      { appid: 400, name: 'Portal', playtime_forever: 42, img_icon_url: '', rtime_last_played: 1400000000 },
      // Some delisted apps come back without a name.
      { appid: 999999, playtime_forever: 0, rtime_last_played: 0 },
    ],
  },
}

export const privateProfileResponse = { response: {} }

export const vanityFound = { response: { steamid: TEST_STEAM_ID, success: 1 } }
export const vanityNotFound = { response: { success: 42, message: 'No match' } }

/** IStoreBrowseService/GetItems with include_assets (trimmed). 999999 is unknown to the store. */
export const storeItemsResponse = {
  response: {
    store_items: [
      {
        item_type: 0,
        id: 3527290,
        success: 1,
        visible: true,
        name: 'PEAK',
        appid: 3527290,
        assets: {
          asset_url_format: 'steam/apps/3527290/${FILENAME}?t=1792684718',
          header: '31bac6b2eccf09b368f5e95ce510bae2baf3cfcd/header.jpg',
          library_capsule: '480bd879ac737921bfa2529a6fea15961267ad21/library_600x900.jpg',
          library_hero: 'b71bcf668c1411086681df7ad5f23930f85eecfe/library_hero.jpg',
        },
      },
      {
        item_type: 0,
        id: 400,
        success: 1,
        appid: 400,
        // Older apps: no library capsule in the store data.
        assets: { asset_url_format: 'steam/apps/400/${FILENAME}?t=1', header: 'header.jpg' },
      },
      { item_type: 0, id: 999999, success: 2 },
    ],
  },
}
