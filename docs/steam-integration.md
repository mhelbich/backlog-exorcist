# Steam integration notes

What's known about getting data into and out of Steam. Decisions based on these notes: [ADR 0003](adr/0003-read-library-via-steam-web-api.md) (reading) and [ADR 0004](adr/0004-write-via-steam-client-devtools.md) (writing).

## Steam Web API (official, read-only)

| Endpoint | Used for | Notes |
|---|---|---|
| `IPlayerService/GetOwnedGames/v1` | Owned games and playtime | Needs `include_appinfo=1` for names and icons. With private "Game details", it returns HTTP 200 with `{"response":{}}`. |
| `ISteamUser/ResolveVanityURL/v1` | Custom URL name to SteamID64 | `success: 1` = found, `42` = no match |
| Store `appdetails`, `appreviews` (public, no key) | Enrichment (slice 2) | Rate limited; cache results |

- The key goes in the query string, so URLs must never be logged ([ADR 0006](adr/0006-api-key-never-logged.md)).
- There's no API for hiding games, collections, private status or removing games from the account.

## Steam client (unofficial, for writes)

**Nothing in this section has been verified yet.** It comes from memory and from community tools; the spike in [ADR 0004](adr/0004-write-via-steam-client-devtools.md#action-items) checks it.

- The client UI is a web page running in an embedded browser (CEF). Starting Steam with `-cef-enable-debugging` exposes its devtools on `localhost:8080`.
- In the client's main JS context, `collectionStore.SetAppsAsHidden(appids, true)` hides games, and collections are created and filled through `collectionStore` as well. Decky and Millennium use this approach.
- Recent Chromium versions reject devtools WebSocket connections whose Origin header isn't allowed, so the connection probably has to come from the Rust side, not from the webview.
- While debug mode is on, any local process can script the logged-in client. Enable it only to apply changes.
- This can break with Steam updates. The ban risk is considered low, since it changes only the user's own library view. "Mark as private" is not verified; check it in devtools before relying on it.
- The same connection can read the library, hidden status and collections without an API key.

## Fallback: cloud storage file

`userdata/<id>/config/cloudstorage/cloud-storage-namespace-1.json`, edited while Steam is closed. Depressurizer uses this approach. It's fragile, because cloud sync can overwrite the changes. Not planned.

## How each game was acquired

Only on `store.steampowered.com/account/licenses`: giveaway or purchase, and the date. The page needs a logged-in session.

## Junk signals

For scoring in slice 2:

- How the game was acquired: giveaway, bundle, free license
- Bundle history: number of bundles from the IsThereAnyDeal API
- Steam review percentage, weighted by review count
- The user's own pattern: played briefly long ago, then dropped
- Overlap between the game's tags and the tags of the most-played games
- HowLongToBeat length (also for the "what to play tonight" picker)

## Images

`packages/core/src/domain/game.ts` builds URLs for the header (460×215, almost always available), the 600×900 capsule (missing for some old apps) and the icon.
