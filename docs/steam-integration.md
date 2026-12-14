# Steam integration notes

What's known about getting data into and out of Steam. Decisions based on these notes: [ADR 0003](adr/0003-read-library-via-steam-web-api.md) (reading) and [ADR 0004](adr/0004-write-via-steam-client-devtools.md) (writing).

## Steam Web API (official, read-only)

| Endpoint | Used for | Notes |
|---|---|---|
| `IPlayerService/GetOwnedGames/v1` | Owned games and playtime | Needs `include_appinfo=1` for names and icons. With private "Game details" and a key from another account, it returns HTTP 200 with `{"response":{}}`; the owner's own key gets the full list even when they're private (checked 2026-12-14, also for `GetUserAchievements` and `GetPlayerAchievements`). |
| `ISteamUser/ResolveVanityURL/v1` | Custom URL name to SteamID64 | `success: 1` = found, `42` = no match |
| `IStoreBrowseService/GetItems/v1` | Image URLs, and store data: tags, categories, reviews, basic info, release date | No key needed. Takes `input_json` with up to 50 app IDs per request here. `include_assets` returns `asset_url_format` plus hashed file names. `include_tag_count: 20` returns `tags` (`tagid`, `weight`, sorted by weight); `include_basic_info` returns `categories` (player, feature and controller category IDs), `basic_info` (developers, publishers, `short_description`) and `is_free`; `include_reviews` returns `reviews.summary_filtered` (`review_count`, `percent_positive`, `review_score` 1 to 9, `review_score_label`); `include_release` returns `release.steam_release_date`. About 2.5 KB per app. **Apps the store doesn't know come back with `success: 15` and `appid: 0`**: key the answer by `id`. |
| `IStoreService/GetTagList/v1` | Tag names | No key needed. `language=english`; 446 tags (2026-12-06), with a `version_hash`. |
| `IStoreBrowseService/GetStoreCategories/v1` | Category names | No key needed. `language=english`; 72 categories with `type`: 1 player modes, 2 features, 3 controller support. |
| Store `appdetails`, `appreviews` (public, no key) | Fallback for enrichment | One app per request and strictly rate limited; prefer GetItems |
| `IPlayerService/GetTopAchievementsForGames/v1` | Achievement count per game | `steamid`, `appids[n]`, `max_achievements=0`; 100 app IDs per request took about 0.5 s (2026-12-08). Games without achievements come back without `total_achievements`. With `max_achievements` up to 8 it also lists the user's rarest unlocked ones. ([ADR 0015](adr/0015-achievements-from-the-web-api.md)) |
| `ISteamUserStats/GetPlayerAchievements/v1` | Only to tell private games apart since [ADR 0016](adr/0016-achievement-sets-from-the-player-service.md) | `steamid`, `appid`, `l=english`: every achievement with `apiname`, `achieved`, `unlocktime`, `name`, `description`. **HTTP 400** `"Requested app has no stats"` for a game without achievements; **HTTP 403** `"Profile is not public"` for a game marked as private in Steam, even with the owner's key and a public profile (a wrong key also answers 403, but without that body). |
| `ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2` | Share of players per achievement (not used since ADR 0016: the schema has it) | No key needed. `gameid`; `percent` comes as a string (`"26.2"`). HTTP 403 with `{}` for a game without achievements. |
| `IPlayerService/GetAchievementsProgress/v1` | Unlocked and total for many games at once | **POST only** (405 for GET), so not usable through the GET-only transport. |

- The key goes in the query string, so URLs must never be logged ([ADR 0006](adr/0006-api-key-never-logged.md)).
- There's no API for hiding games, collections, private status or removing games from the account.

## Steam client devtools

Unofficial, used for writes ([ADR 0004](adr/0004-write-via-steam-client-devtools.md)). Verified on 2026-12-05 against the current Windows client. Steam updates can change any of it. The ban risk is considered low, since it changes only the user's own library view.

**Connecting**
- Close Steam fully (`steam.exe -shutdown`), then start it with `-cef-enable-debugging`. The devtools then listen on `127.0.0.1:8080`. The app does this itself ([ADR 0013](adr/0013-app-restarts-steam-for-debug-mode.md)): the path is in `HKCU\Software\Valve\Steam`, value `SteamExe` on Windows (forward slashes, lower case).
- `GET http://127.0.0.1:8080/json` lists the targets. The client's main JS context is the one titled `SharedJSContext` (URL `https://steamloopback.host/index.html?...`). The other targets are menus and the visible windows.
- Connect to its `webSocketDebuggerUrl` and send `Runtime.evaluate` with `awaitPromise: true, returnByValue: true`.
- Steam starts its browser process with `--remote-allow-origins=*`, so WebSocket connections with any Origin header (or none) are accepted. `/json` sends no CORS headers, so a web page can't read the target list.

**Reading** (no API key needed)
- `collectionStore.userCollections`: every collection in the sidebar, including system ones (`favorite`, `uncategorized`, `type-music`, ...). User collections have IDs like `uc-<random>`. Useful fields: `id`, `displayName`, `bIsDynamic`, `bIsEditable`, `allApps` (app overview objects).
- **Don't read `userCollections`.** It's a keep-alive MobX computed over a plain field (`m_mapCollectionsFromStorage`), so it tracks no dependencies. Read once before Steam has loaded the collections from cloud storage, it throws `TypeError: Cannot read properties of undefined (reading 'values')` and keeps throwing that cached error until Steam restarts (seen 2026-12-08 on a fresh Steam install, where the app's status check ran while Steam was loading). The app reads `collectionStore.collectionsFromStorage` instead: a plain getter, `undefined` while loading, then a MobX map of the stored collections (user ones, `favorite`, `hidden`). `appStore.allApps` is also a keep-alive computed, but it tracks the app map and recovers by itself.
- `collectionStore.GetCollection('hidden')` holds the hidden games; `collectionStore.BIsHidden(appId)` checks one game.
- `appStore.GetAppOverviewByAppID(appId)`: app details as the client sees them (`display_name`, ...).
- `appStore.BIsAppPrivate(appId)`: private status (read only).

**Writing**
- Hide or unhide: `await collectionStore.SetAppsAsHidden([appId, ...], true | false)`. It applies immediately and is written to cloud storage (key `hidden`), like a click in the client.
- New collection: `collectionStore.NewUnsavedCollection(name, undefined, [])`, then `await collection.Save()`. The third argument does not add apps.
- Fill a collection: `collection.AsDragDropCollection().AddApps([overview, ...])`, then `await collection.Save()`. `AddApps` needs overview objects from `appStore.GetAppOverviewByAppID`; **bare app IDs are silently ignored**.
- Remove from a collection: `collection.AsDragDropCollection().RemoveApps([overview, ...])`, then `await collection.Save()`. Same trap: **bare app IDs are silently ignored** (verified 2026-12-05).
- Rename: `collection.AsEditableCollection().displayName = newName`, then `await collection.Save()`. The ID stays the same (verified 2026-12-05).
- Cloud storage keeps each user collection under its ID as `{"id","name","added":[...],"removed":[...]}`; `Delete()` removes the entry.
- Delete a collection: `await collection.Delete()`. Create (empty), rename and delete were verified through the app on 2026-12-06.
- User collection IDs are `uc-` plus 12 to 14 Base64-like characters; seen so far: letters, digits, `*` and `+` (e.g. `uc-J*+StnrgTpMgs`).
- Find collections by name: `collectionStore.GetUserCollectionsByName(name)` returns an array, since names aren't unique.
- **"Mark as private" can't be set** from the client's JS: there's no setter in `collectionStore`, `appStore` or `SteamClient.*`. Out of scope.
- The methods are minified MobX actions (`toString()` shows native code) with no documented signatures. Read the state back after every write.

<a id="app-overviews"></a>
**App overviews** (checked 2026-12-05, read only)
- `appStore.allApps` (a getter returning an array) lists every app in the Steam library: 677 for this account, against 408 from `GetOwnedGames`. It includes hidden apps and every app that is in a collection; `visible_in_game_list` is `true` for all of them.
- `appStore.GetAppOverviewByAppID(id)` also answers for owned apps that aren't listed (ended playtests) and returns `null` for apps the account doesn't own.
- Non-Steam shortcuts show up with large IDs (here 2708401921, above 2^31 but within u32).
- Useful fields: `appid`, `display_name`, `app_type`, `optional_parent_app_id` (the full game, for playtests and servers), `visible_in_game_list`, `rt_purchased_time`, `rt_last_time_played`, `minutes_playtime_forever`, `review_percentage_with_bombs` / `review_score_with_bombs` (and `_without_bombs`), `metacritic_score`, `size_on_disk` (unset for apps that aren't installed), `sort_as`. `rt_purchased_time` was set for 676 of 677 apps, a review percentage for 478.
- Checked 2026-12-08 on 506 games: 464 have a review percentage, and `_with_bombs` and `_without_bombs` differ for only 5 of them, by at most 5 points; the app stores the one without bombs. `metacritic_score` (0 when unknown) is set for 197; it differs from the Steam percentage by up to 30 points in both directions, so the app shows it as its own column. **Steam has almost stopped carrying Metacritic scores for new releases**: by release year, 12 of 13 games from 2011 have one, 18 of 51 from 2018, 1 of 39 from 2024, 1 of 20 from 2025 and 0 of 17 from 2026. The store's `appdetails` (`filters=metacritic`) agrees: nothing for Monster Hunter Wilds (2246340) or Helldivers 2 (553850), 76 for Backpack Hero. A critic score for recent games needs another source.
- `globalThis.appAchievementProgressCache` (methods `GetAchievementProgress`, `BGameHasAchievements`, `GetCompletedGroups`, ...) holds the client's achievement progress: `GetAchievementProgress(appId)` returns only a percentage, 0 at first and the real value once the client has fetched it over the network (checked 2026-12-08). The app uses the Web API instead ([ADR 0015](adr/0015-achievements-from-the-web-api.md)).
- `app_type` is a bit value. Seen on this account: `1` game (506), `4` tool, which covers dedicated servers, SDKs and benchmarks (160; the Web API lists none of them), `8192` soundtrack (8), `65536` beta, which is what playtests are, `2` application, `1073741824` non-Steam shortcut. `8` (demo) is expected but wasn't present.
- **Test servers are plain games** (`app_type 1`, no parent), e.g. "Battlerite Public Test", "Rainbow Six Siege - Test Server". Only the name gives them away.
- **Ended playtests**: `GetOwnedGames` still lists them (here 5 playtests), but only one is in `appStore.allApps`. The others (e.g. "Deadzone Rogue 2 Playtest") have an overview by ID with `app_type 65536` and a parent, but `visible_in_game_list` is unset: Steam shows them nowhere, not even in search. `steam://nav/games/details/<id>` still opens their page.

**Security**
- While debug mode is on, any local process can script the logged-in client, including the store session. So can any web page that learns the target ID. Enable it only to apply changes, then restart Steam without the flag.

## Achievements from the client (checked 2026-12-14)

A spike for reading the library without the Web API (no key). In `SharedJSContext`, read only:

- `appAchievementProgressCache.m_achievementProgress.mapCache` (a MobX map, read with `.entries()`): one entry per owned game, already loaded, no request. Fields: `unlocked`, `total`, `percentage`, `all_unlocked`, `groups_completed_base` / `groups_total_base`, `groups_completed_dlc` / `groups_total_dlc`, `base_game_total`, `cache_time`, `vetted`. 506 entries on the developer's library, 402 with achievements (the same count as through the Web API).
- `SteamClient.Apps.GetMyAchievementsForApp(String(appId))`: `{ result, data: { rgAchievements } }`, `result` 1 with a list, 2 for a game without achievements. Per achievement: `strID` (the API name, joins with `internal_name` from `GetGameAchievements`), `strName`, `strDescription`, `bAchieved`, `rtUnlocked` (Unix seconds), `strImage`, `bHidden`, `flMinProgress` / `flCurrentProgress` / `flMaxProgress`. No set (group) per achievement and no global share: those come from the keyless schema. About 240 ms per game (40 games, 2,716 achievements in 9.6 s).
- **Games marked private work**: 13 on the developer's library, full lists, where `GetPlayerAchievements` answers 403.
- Not built: with the owner's key the Web API isn't blocked by private game details, so this is only needed for using the app without an API key.

## Fallback: cloud storage file

`userdata/<id>/config/cloudstorage/cloud-storage-namespace-1.json`, edited while Steam is closed. Depressurizer uses this approach. It's fragile, because cloud sync can overwrite the changes. Not planned.

## Achievement Sets (checked 2026-12-08)

Steam's Achievement Sets (client beta since 2026-10-15) let developers split a game's achievements into a base set and sets per DLC or season, and archive ones that can't be earned anymore. Games opt in one by one; launch reports name about 17 (Against the Storm, Age of Wonders 4, American Truck Simulator, DREDGE, PowerWash Simulator, ...). None of them is in the developer's library.

- **The Web API has sets, in the Player service** (found 2026-12-08 by reading how the client's achievements page loads them). Both are plain GET:
  - `IPlayerService/GetGameAchievements/v1` (`appid`, `language`; works without a key): `achievements[]` with `internal_name` (the API name), `localized_name`, `localized_desc`, `hidden`, `player_percent_unlocked` (global share as a string), `internal_key`, `min_progress_int` / `max_progress_int`, `progress_type`, `groupid` and `archived`; `groups[]` with `groupid` (0 is the base game, `localized_name` empty), `localized_name`, `dlcappid`, `archived`, `developeronly`, `ispublic`, `total_achievements` and `completion_achievements`; plus `schema_version` and `schema_hash`. Brotato: 71 KB, base game 94, Primal Dread 21 (DLC 4498220), Abyssal Terrors 85 (DLC 2868390).
  - `IPlayerService/GetUserAchievements/v1` (`appid`, `steamid`, key): `achievements[]` with `internal_key`, `unlocked`, `unlock_time` and `progress_int`; `groups[]` with `groupid`, `is_achievable`, `completed_achievements`, `is_completed` and `time_completed`; plus the same `schema_hash`. Brotato: 34 of the base game's 94, 0 and 4 in the DLC sets, as the client shows.
  - A game without achievements answers `{"response":{}}` for both. A game marked private answers HTTP 200 with only an empty base group (no `achievements`), unlike `GetPlayerAchievements`' 403.
  - The global percentages, the schema and the sets come in one request per game, and the schema can be reused while `schema_hash` stays the same.
- The older calls have no sets: `GetPlayerAchievements`, `GetSchemaForGame` and `GetGlobalAchievementPercentagesForApp` have no set or group fields, also for games that use sets (Against the Storm 1336490, DREDGE 1562430, PowerWash Simulator 1290000). The store's `appdetails?filters=achievements` has an `archived` flag, but only on the 10 highlighted achievements.
- **`IPlayerService/GetAchievementsProgress` answers 401 for a Web API key**, in every form tried (POST with form fields, `input_json`, key in the query or the body): it needs a signed-in user's access token. GET answers 405.
- **The client also keeps set progress per game, also the stable one** (no `package\beta` file; client version 1794536281). Entries in `appAchievementProgressCache` (devtools) carry `unlocked`, `total`, `all_unlocked`, `groups_completed_base`, `groups_total_base`, `groups_completed_dlc`, `groups_total_dlc` and `base_game_total`; `GetCompletedGroups(appId)` returns `{base, dlc}`. They are fields 9 to 12 of the protobuf message in `sp.js`, and the library's game list uses `GetCompletedGroups` for its achievement tag. An entry is fetched again when the game was played after its `cache_time`. For four games without sets: one base group and `base_game_total` equal to `total`.
- **Filling the cache for the whole library takes one request.** `GetAchievementProgress(appId)` returns the cached percentage and, when the entry is missing or older than the last session, adds the app to `m_mapQueuedCacheMisses` and starts a 100 ms timer. `RequestCacheUpdate()` then sends one `GetAchievementsProgress` for every queued app over the client's own connection, stores the answers, clears the queue and saves the cache file. On 2026-12-08: all 506 library games in 0.5 s; 402 have achievements, 32 are all unlocked.
- **Trap: only queue apps that have an overview.** `RequestCacheUpdate` reads `GetAppOverviewByAppID(appid).rt_last_time_played` for every answer. For an app the library doesn't list, that throws before the queue is cleared, and since queuing never restarts the timer for apps already queued, the cache stops updating until Steam restarts. Happened once while probing with an app ID outside the library.
- **12 of 402 games use sets** (2026-12-08). Brotato: 200 achievements, 94 in the base game, base set 0/1, DLC sets 0/2. Outer Wilds: 18, 17 in the base game, no DLC set. Some games split the base game into several sets (Left 4 Dead 2 0/4, 100% Orange Juice 0/13), and Turnip Boy Commits Tax Evasion has both base sets complete. Only the counts per set are known, not how many achievements of the base game are unlocked.

## How each game was acquired

The full answer (date, package and acquisition method: Steam Store, Retail, Gift/Guest Pass, Complimentary) is only on `store.steampowered.com/account/licenses`, which needs a logged-in store session. The client's `SharedJSContext` (origin `steamloopback.host`) can't read it: `fetch` with credentials fails cross-origin (checked 2026-12-08). No store page is a devtools target unless the user has one open, and running scripts in such a page would go beyond ADR 0004.

What the client does know, per game, after `appDetailsStore.RequestAppDetails(appid)` (checked 2026-12-08 on 506 games, about a second per 25):

- `eAppOwnershipFlags`, a bit set (Steam's `EAppOwnershipFlags`): 1 OwnsLicense, 2 FreeLicense, 8 LowViolence, 32 SharedLicense (Family Sharing), 64 FreeWeekend, 128 RetailLicense (CD key), 2048 LicensePermanent, 16384 AutoGrant, 32768 PendingGift, among others.
- `bIsFreeApp` (free to play), `bFreeRemovableLicense`, `rtPurchased`, `strOwnerSteamID`.
- The app reads these in batches of 50 (`steam_client_ownership`) after a Steam read. Seen: 413 paid licenses (5 of them low-violence versions, 1 a retail key); 54 free licenses, 19 of them for games that aren't free to play (giveaways and claimed promotions, for example Age of Empires III: DE); 56 free-to-play apps in all; 18 Family Sharing. Bundle keys (Humble and the like) don't set RetailLicense, so key and store purchases can't be told apart here, and gifts aren't marked at all.

Prices: GetItems answers with `best_purchase_option` even without `include_all_purchase_options`: `final_price_in_cents` (a string), and with a running discount `original_price_in_cents`, `formatted_original_price` and `discount_pct`, for the request's `country_code`, without a key or session. There is no currency code, only formatted strings (`4,99€`, `$4.99`, `22,99 zł`), so totals copy the format of one price (`formatPriceLike`). The store country comes from the client: `SteamClient.User.GetIPCountry()` (`DE` here), read with the client state. What was paid is only in the purchase history (`store.steampowered.com/account/history`, logged in; bundles and wallet top-ups show as one line). The store price on the purchase day would need a price history service such as IsThereAnyDeal (API key).

## Delisted games (checked 2026-12-08)

GetItems marks a store page that is no longer sold with `unlisted: true` (success 1, no `best_purchase_option`): Spec Ops: The Line, Burnout Paradise, HITMAN (2016), Metro 2033, Total War: SHOGUN 2, but also Half-Life 2: Episode One and Lost Coast, which are only sold as part of a bundle now. Apps the store no longer knows at all come back with `success: 15` and `visible: false` (Red Orchestra: Ostfront 41-45, Blackscreen Simulator). Apps that are only blocked in the asked country look the same but carry `unvailable_for_country_restriction: true` (Steam's spelling): of 70 games unknown in DE, 25 were sold in the US store (Max Payne, Five Nights at Freddy's: Sister Location, HuniePop). The app asks the US store for those, keeps their tags and reviews without a price and marks them `regionBlocked`; they don't count as delisted. Companion apps (Modern Warfare 2 Multiplayer) and soundtracks have no price but aren't unlisted. On the developer's library, the rest are delisted: 45 unknown to the store everywhere and 29 unlisted. The app treats both as "no longer in the store" (`isDelisted`); the store gives no date.

## Junk score (tuned 2026-12-08)

The score and its weights are in [ADR 0018](adr/0018-explainable-junk-score.md) and `domain/junk.ts`. They were tuned on the developer's library (506 games, no marks yet) by running each signal alone and looking at outliers:

- How often signals fire: 262 games never played, 95 played under an hour (76 of them last played 2+ years ago), 19 claimed free, 35 free to play, 45 removed from the store, 29 unlisted, 49 with reviews under 70%, 39 with fewer than 100 reviews, 4 with Metacritic under 60.
- Bundles (3+ games bought in the same second): 49 games in 14 purchases. Dropped: keys activated one by one don't show, and it didn't separate junk.
- Region-blocked games (see "Delisted games") first looked removed and had no reviews; 25 games, fixed before the score.
- "300+ achievements" as a farm signal hit Dead by Daylight, Company of Heroes 2, PAYDAY 2 and Geometry Dash. The rule that only finds farms: 50+ unlocked in under an hour (Hentai Girl, 3000 in 10 minutes), or 500+ achievements with fewer reviews than achievements (HardBall, Ninja Way, Tower climber).
- Review percentages with very few reviews are noise (ROAD HOMEWARD 4: 0% of 1); they count from 10 reviews.
- Unlisted often means replaced by a new edition (GTA III, Shogun 2, Skyrim, Metro 2033), so it only counts with weak or no reviews.
- A free license on an app the store no longer knows is ambiguous: Fractured Space has the same flags as Warframe (2051) but no free-to-play marker, which went with the store entry. It doesn't count as claimed free.
- Heavy play outweighs bad reviews: Monster Hunter Wilds (53%, 222 hours) and Heroes VI (47%, 20 hours) score 0.
- Result with the real code after a store refetch: 37 likely junk (45+), 94 maybe (30 to 44), 372 unlikely. The top: Scavengers, HardBall, Virus Z, The Castle Disaster, Ninja Way.

Not used: genres, tags and content (ADR 0018). Left for later: bundle history from IsThereAnyDeal, HowLongToBeat length and tag overlap with the most-played games, which fit the "what to play tonight" picker better.

## Images

Steam moved store images to hashed paths, e.g. `store_item_assets/steam/apps/3527290/31bac6b2…/header.jpg`. The old pattern `cdn.cloudflare.steamstatic.com/steam/apps/<id>/header.jpg` still works for many older games but returns 404 for newer ones (PEAK, Hell Maiden). The hash can't be derived, so:

- On every refresh, core asks GetItems for the image paths (`getStoreImages`) and stores them as `library.images.v1`.
- `include_assets` also returns `library_hero` (3840x1240, used for the game details header), `hero_capsule`, `main_capsule`, `small_capsule` and `_2x` variants, but no logo (checked 2026-12-08). The client takes its hero from the app info (`appDetailsStore.GetAppDetails(id).libraryAssets.strHeroImage`, built by `GetHeroImagesForAppId`), with the user's own artwork first (`appStore.GetCustomHeroImageURLs`); for Warframe both name the same hashed file as `library_hero`. The client also knows a hashed `logo.png` that `GetItems` doesn't return. **The old unhashed `library_hero.jpg` serves outdated art** (Warframe showed an old hero), so it is never used: image URLs stored before hero art get it looked up by `enrich()`, and until then the details show the store header.
- Logos (checked 2026-12-08): GetItems has none, but the client loads them with a game's details. `appDetailsStore.RequestAppDetails(appid)` (what the game page uses) resolves with `libraryAssets`: `strLogoImage` (a hashed `<sha1>/logo.png`, or plain `logo.png` for some games), `logoPosition` (`pinnedPosition`: BottomLeft, UpperLeft, CenterCenter, UpperCenter or BottomCenter; `nWidthPct`, `nHeightPct` of the hero) and the hero, capsule and header paths. It works for games never opened in the client. The URL is the store asset folder plus that path and `?t=<rt_store_asset_mtime>`; `shared.akamai.steamstatic.com` serves it (Warframe 230410: BottomLeft 87/77, Brotato 1942280: UpperCenter 28/84). `GetLogoImagesForAppId` reads the same details, so it's empty until they're loaded. A user's own logo position (`GetCustomLogoPosition`) is ignored here, like custom heroes. The app reads it per game when the details open (`steam_client_app_logo`) and keeps it as `steam.logos.v1`.
- Screenshots and trailers (checked 2026-12-09): GetItems with `include_screenshots` lists `screenshots.all_ages_screenshots[]` as paths under the store assets (`steam/apps/<id>/ss_<hash>.jpg?t=…`, older games `steam/apps/<id>/0000003256.jpg?t=…`); inserting `.600x338` before `.jpg` gives a thumbnail (85 KB instead of 450 KB). `include_trailers` lists `trailers.highlights[]`: `microtrailer` (a short silent preview as WebM and MP4, about 2 MB) on `https://video.akamai.steamstatic.com/store_trailers/` (also `video.fastly`; not on the store assets host), `screenshot_medium` as the poster through `trailer_url_format` (`steam/apps/${FILENAME}?t=…`), and the full trailer only as `adaptive_trailers` (DASH AV1/H.264 and HLS), which the webview can't play without a player library such as hls.js. The app shows microtrailers and screenshots in the game details, asked from the US store, once per session; the CSP allows `media-src` from the video host.
- Games the store doesn't know (delisted, test builds) fall back to the old pattern (`legacyImageUrls`); the UI hides images that still fail.
- Measured on a library of 408 games (2026-12-05): 395 resolved through the store, 13 used the fallback, 407 images loaded, and 1 test build has no image at all.
- Apps only the client lists (Family Sharing, some free licenses) aren't in the Web API's answer, so Refresh alone missed them: on 2026-12-06, 9 of them fell back to the old pattern and none loaded. Refresh now includes them, and Read from Steam looks up the ones that still have no images. 8 resolved; the ninth (615000) is unknown to the store (`success: 15`, `visible: false`) and has no image on the CDN.
