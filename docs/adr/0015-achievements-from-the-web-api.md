# 0015. Achievement progress comes from the Web API, fetched incrementally

- Status: Accepted; the per-game calls are superseded by [ADR 0016](0016-achievement-sets-from-the-player-service.md)
- Date: 2026-12-08
- Deciders: Matthias

## Context
The user goes for 100% where it's reasonable: not when the last achievements take unreasonable effort or need other players. The library should show progress per game, what's left and how hard it is. "100%" isn't the same as the Completed mark: fully cleared games often keep being played.

Measured on the developer's library (506 games, 2026-12-08):
- `IPlayerService/GetAchievementsProgress` would give unlocked and total for many games at once, but it only accepts POST. The Web API path (the `HttpClient` port, Rust's `steam_get`) is GET only.
- `IPlayerService/GetTopAchievementsForGames` takes 100 app IDs per request (about 0.5 s) and returns `total_achievements` (absent when a game has none): 402 of 506 games have achievements, 202 of them were played.
- `ISteamUserStats/GetPlayerAchievements` (per game, `l=english`) returns every achievement with `achieved`, `unlocktime`, name and description. A game without achievements answers HTTP 400 (`"Requested app has no stats"`).
- `ISteamUserStats/GetGlobalAchievementPercentagesForApp` (per game, no key) returns the share of players per achievement; HTTP 403 for a game without achievements.
- The client's `appAchievementProgressCache` gives only a percentage, fills itself one game at a time over the network, and needs debug mode.

## Options considered

| Option | For | Against |
|---|---|---|
| Steam client (devtools) | No extra requests | Percentage only, lazy, needs debug mode |
| Web API, every game every time | Always fresh | About 800 requests per run |
| **Web API, incremental** | Works without debug mode; full detail; few requests after the first run | First run is about 200 per-game requests; data can lag until the next run |
| `GetAchievementsProgress` via POST | One request for all totals and counts | Widens the GET-only transport and `steam_get` ([ADR 0007](0007-desktop-api-key-stays-in-rust.md)) |

## Decision
- Totals for every game from `GetTopAchievementsForGames` (`max_achievements=0`), batched by 100, at most once a day.
- The achievement list (`GetPlayerAchievements`) and global percentages only for games that have achievements and were played. They're fetched again when the game was played after the last fetch, its total changed, or the data is 30 days old. Never-played games count as 0 unlocked without a request.
- Stored per app as `achievements.v1` (total, fetch times, the list with unlock times and global percentages), separate from the snapshot like the store data.
- Derived per game: unlocked, total, 100%, how many are left, the rarest one left (lowest global share), and how many left ones look multiplayer-bound. That last one is a heuristic: keywords in name or description (online, multiplayer, PvP, co-op, ranked, ...), counted only when the store lists a multiplayer mode for the game.
- 100% is shown as data, not as a mark: marks stay the fixed triage axis.

## Consequences
- The first run after this change takes about half a minute in the background on a library like this; later runs only fetch what was played. Measured through the CLI: 183 lists in about 20 s at 4 at a time, then no requests on the next run; `achievements.v1` is 1.9 MB for 408 games.
- Games marked as private in Steam ("Mark as private") answer `GetPlayerAchievements` with HTTP 403 and `{"playerstats":{"error":"Profile is not public"}}`, even with the owner's key and a public profile. They're stored as private and shown as such; a 403 without that body still counts as a rejected key.
- Hidden achievements show the description Steam returns for them, which may be empty while they're locked.
- Possible follow-ups: skipping single achievements so a game counts as done, an automation condition on 100%, a detail view per game.
