/**
 * Store responses recorded on 2026-12-06 (trimmed): IStoreBrowseService/GetItems with tags, basic info,
 * reviews and release, IStoreService/GetTagList and IStoreBrowseService/GetStoreCategories.
 */

/** Portal, Warframe (free) and 999999, which the store doesn't know: it comes back with appid 0. */
export const storeDetailsResponse = {
  response: {
    store_items: [
      {
        item_type: 0,
        id: 400,
        success: 1,
        visible: true,
        name: 'Portal',
        appid: 400,
        type: 0,
        tagids: [1664, 5537, 3839],
        categories: {
          supported_player_categoryids: [2],
          feature_categoryids: [22, 62],
          controller_categoryids: [28],
        },
        reviews: {
          summary_filtered: { review_count: 176021, percent_positive: 98, review_score: 9, review_score_label: 'Overwhelmingly Positive' },
          summary_language_specific: { review_count: 85473, percent_positive: 98, review_score: 9, review_score_label: 'Overwhelmingly Positive' },
        },
        basic_info: {
          publishers: [{ name: 'Valve', creator_clan_account_id: 4 }],
          developers: [{ name: 'Valve', creator_clan_account_id: 4 }],
        },
        tags: [
          { tagid: 1664, weight: 1373 },
          { tagid: 5537, weight: 1034 },
          { tagid: 3839, weight: 836 },
        ],
        release: { steam_release_date: 1191999660, original_release_date: 1191999600 },
        // Shape recorded on 2026-12-08 (DE, a running discount); the amounts are made up.
        best_purchase_option: {
          packageid: 469,
          purchase_option_name: 'Portal',
          final_price_in_cents: '245',
          original_price_in_cents: '979',
          formatted_final_price: '2,45€',
          formatted_original_price: '9,79€',
          discount_pct: 75,
          active_discounts: [{ discount_amount: '734', discount_description: '#discount_desc_preset_weeklong', discount_end_date: 1797271200 }],
          user_can_purchase_as_gift: true,
          included_game_count: 1,
        },
      },
      {
        item_type: 0,
        id: 230410,
        success: 1,
        visible: true,
        name: 'Warframe',
        appid: 230410,
        type: 0,
        is_free: true,
        tags: [
          { tagid: 113, weight: 900 },
          { tagid: 3859, weight: 800 },
          // A tag the name list doesn't have (yet).
          { tagid: 777777, weight: 100 },
        ],
        categories: { supported_player_categoryids: [1, 9], feature_categoryids: [22] },
        reviews: {
          summary_filtered: { review_count: 684849, percent_positive: 87, review_score: 8, review_score_label: 'Very Positive' },
        },
        basic_info: {
          short_description: '  Ninjas play free.  ',
          publishers: [{ name: 'Digital Extremes' }],
          developers: [{ name: 'Digital Extremes' }],
        },
        release: { steam_release_date: 1364320800 },
      },
      { item_type: 0, id: 999999, success: 15, visible: false, name: '', store_url_path: 'app/0/', store_url_slug: '', appid: 0 },
    ],
  },
}

export const tagListResponse = {
  response: {
    version_hash: '711684454',
    tags: [
      { tagid: 113, name: 'Free to Play' },
      { tagid: 1664, name: 'Puzzle' },
      { tagid: 3839, name: 'First-Person' },
      { tagid: 3859, name: 'Multiplayer' },
      { tagid: 5537, name: 'Puzzle Platformer' },
    ],
  },
}

export const storeCategoriesResponse = {
  response: {
    categories: [
      { categoryid: 1, type: 1, internal_name: 'Multi-player', display_name: 'Multi-player' },
      { categoryid: 2, type: 1, internal_name: 'Single-player', display_name: 'Single-player' },
      { categoryid: 9, type: 1, internal_name: 'Co-op', display_name: 'Co-op' },
      { categoryid: 22, type: 2, internal_name: 'Steam Achievements', display_name: 'Steam Achievements' },
      { categoryid: 28, type: 3, internal_name: 'Full Controller Support', display_name: 'Full controller support' },
      { categoryid: 62, type: 2, internal_name: 'Family Sharing', display_name: 'Family Sharing' },
    ],
  },
}
