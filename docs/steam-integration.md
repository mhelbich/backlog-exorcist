# Steam integration notes

What's known about getting data into and out of Steam. Decisions based on these notes: [ADR 0003](adr/0003-read-library-via-steam-web-api.md) (reading) and [ADR 0004](adr/0004-write-via-steam-client-devtools.md) (writing).

## Steam Web API (official, read-only)

| Endpoint | Used for | Notes |
|---|---|---|
| `IPlayerService/GetOwnedGames/v1` | Owned games and playtime | Needs `include_appinfo=1` for names and icons. With private "Game details", it returns HTTP 200 with `{"response":{}}`. |
| `ISteamUser/ResolveVanityURL/v1` | Custom URL name to SteamID64 | `success: 1` = found, `42` = no match |
| `IStoreBrowseService/GetItems/v1` | Image URLs, and store data: tags, categories, reviews, basic info, release date | No key needed. Takes `input_json` with up to 50 app IDs per request here. `include_assets` returns `asset_url_format` plus hashed file names. `include_tag_count: 20` returns `tags` (`tagid`, `weight`, sorted by weight); `include_basic_info` returns `categories` (player, feature and controller category IDs), `basic_info` (developers, publishers, `short_description`) and `is_free`; `include_reviews` returns `reviews.summary_filtered` (`review_count`, `percent_positive`, `review_score` 1 to 9, `review_score_label`); `include_release` returns `release.steam_release_date`. About 2.5 KB per app. **Apps the store doesn't know come back with `success: 15` and `appid: 0`**: key the answer by `id`. |
| `IStoreService/GetTagList/v1` | Tag names | No key needed. `language=english`; 446 tags (2026-12-06), with a `version_hash`. |
| `IStoreBrowseService/GetStoreCategories/v1` | Category names | No key needed. `language=english`; 72 categories with `type`: 1 player modes, 2 features, 3 controller support. |
| Store `appdetails`, `appreviews` (public, no key) | Fallback for enrichment | One app per request and strictly rate limited; prefer GetItems |
| `IPlayerService/GetTopAchievementsForGames/v1` | Achievement count per game | `steamid`, `appids[n]`, `max_achievements=0`; 100 app IDs per request took about 0.5 s (2026-12-08). Games without achievements come back without `total_achievements`. With `max_achievements` up to 8 it also lists the user's rarest unlocked ones. ([ADR 0015](adr/0015-achievements-from-the-web-api.md)) |
| `ISteamUserStats/GetPlayerAchievements/v1` | The user's achievements in one game | `steamid`, `appid`, `l=english`: every achievement with `apiname`, `achieved`, `unlocktime`, `name`, `description`. **HTTP 400** `"Requested app has no stats"` for a game without achievements; **HTTP 403** `"Profile is not public"` for a game marked as private in Steam, even with the owner's key and a public profile (a wrong key also answers 403, but without that body). |
| `ISteamUserStats/GetGlobalAchievementPercentagesForApp/v2` | Share of players per achievement | No key needed. `gameid`; `percent` comes as a string (`"26.2"`). HTTP 403 with `{}` for a game without achievements. |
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

## Fallback: cloud storage file

`userdata/<id>/config/cloudstorage/cloud-storage-namespace-1.json`, edited while Steam is closed. Depressurizer uses this approach. It's fragile, because cloud sync can overwrite the changes. Not planned.

## How each game was acquired

Only on `store.steampowered.com/account/licenses`: giveaway or purchase, and the date. The page needs a logged-in session.

## Junk signals

For scoring in slice 2:

- How the game was acquired: giveaway, bundle, free license
- Bundle history: number of bundles from the IsThereAnyDeal API
- Steam review percentage, weighted by review count (stored per app since the enrichment, `store.details.v1`)
- The user's own pattern: played briefly long ago, then dropped
- Overlap between the game's tags and the tags of the most-played games
- HowLongToBeat length (also for the "what to play tonight" picker)

## Images

Steam moved store images to hashed paths, e.g. `store_item_assets/steam/apps/3527290/31bac6b2…/header.jpg`. The old pattern `cdn.cloudflare.steamstatic.com/steam/apps/<id>/header.jpg` still works for many older games but returns 404 for newer ones (PEAK, Hell Maiden). The hash can't be derived, so:

- On every refresh, core asks GetItems for the image paths (`getStoreImages`) and stores them as `library.images.v1`.
- Games the store doesn't know (delisted, test builds) fall back to the old pattern (`legacyImageUrls`); the UI hides images that still fail.
- Measured on a library of 408 games (2026-12-05): 395 resolved through the store, 13 used the fallback, 407 images loaded, and 1 test build has no image at all.
- Apps only the client lists (Family Sharing, some free licenses) aren't in the Web API's answer, so Refresh alone missed them: on 2026-12-06, 9 of them fell back to the old pattern and none loaded. Refresh now includes them, and Read from Steam looks up the ones that still have no images. 8 resolved; the ninth (615000) is unknown to the store (`success: 15`, `visible: false`) and has no image on the CDN.
