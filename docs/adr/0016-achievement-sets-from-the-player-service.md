# 0016. Achievements per game from the Player service, counted by achievable sets

- Status: Accepted
- Date: 2026-12-08
- Deciders: Matthias
- Supersedes the per-game calls of [ADR 0015](0015-achievements-from-the-web-api.md); its totals, timing and storage stay.

## Context
Steam's Achievement Sets split a game's achievements into a base set and sets per DLC or season, and let developers archive achievements that can't be earned anymore. Counting every achievement, as ADR 0015 does, keeps games like Brotato (94 base achievements, 106 in two DLC sets) from ever reaching 100% without the DLC, and that's exactly the case the user wants handled.

The client's achievements page gets its data from two Player service methods, and both answer plain GET requests on the Web API ([findings](../steam-integration.md#achievement-sets-checked-2026-12-08)):
- `IPlayerService/GetGameAchievements`: the schema with sets (`groupid`, name, `dlcappid`, archived), and per achievement its set, archived and hidden flags, the global share and the progress target. No key needed; `schema_hash` identifies the version.
- `IPlayerService/GetUserAchievements`: unlocked achievements with times and progress counters, and per set whether it's achievable for the user (false for DLC they don't own) and completed.

On the developer's library, 12 of 402 games with achievements use sets. Some split the base game itself (Left 4 Dead 2: four sets, none of them DLC).

## Options considered

| Option | For | Against |
|---|---|---|
| Keep GetPlayerAchievements and global percentages | Already built | No sets, no ownership, no archived flags; DLC achievements block 100% |
| Set progress from the client's cache (devtools) | One request for the whole library | Debug mode only; counts per set, not which achievement is in which |
| **Player service, per game** | Sets, ownership, archived, global shares and progress in two requests per game; the schema is reused while its hash stays the same | Internal methods the client uses, not documented as public Web API |

## Decision
- Per game: `GetUserAchievements` first. `GetGameAchievements` only when the stored schema hash differs or there's none. Global percentages come with the schema, so their separate request goes.
- An achievement counts when its set is achievable for the user (missing means yes), the set isn't archived and the achievement isn't archived. 100% means every counted achievement is unlocked. Achievements left out are reported, not hidden.
- Sets with a DLC app ID are DLC sets; all others, named or not, belong to the base game.
- A game marked private and a played game with nothing unlocked answer the same way. Only then, `GetPlayerAchievements` is asked as well: its HTTP 403 with a `playerstats` error marks the game private (ADR 0015).
- The batched totals from `GetTopAchievementsForGames` don't always equal the schema's count (Outer Wilds: 18 against 31), so a list is fetched again when the batched total changed since the last fetch, not when it differs from the list.
- Records stored by ADR 0015 have no schema hash and are fetched again once.

## Consequences
- The library counts achievable achievements: Brotato shows the base game and the owned DLC sets, Outer Wilds leaves out the DLC set the user doesn't own.
- The detail view groups achievements by set and shows progress counters where the game reports them.
- These methods aren't documented for the public Web API and may change; the parsers treat a missing field as unknown, and the Steam client's own page depends on them too.
