# 0012. Steam is the source of truth for organization; the app edits it with pending changes

- Status: Accepted (built in slice 2, 2026-12-05 to 2026-12-06); point 5 (marks) superseded in part by [ADR 0017](0017-verdict-marks-and-a-status-group.md); point 4 (running automations adds pending changes) superseded by [ADR 0023](0023-rules-apply-continuously.md); "removals never from an automation" superseded by [ADR 0025](0025-rules-can-remove-from-a-collection.md)
- Date: 2026-12-05
- Deciders: Matthias

## Context
The first version of the Steam client bridge ([0004](0004-write-via-steam-client-devtools.md)) syncs in one direction only: local marks become hide/unhide and additions to collections, driven by editable rules per mark. Using it showed that this mixes two different questions:

- **Triage:** "is this game worth my time?" One answer per game: the marks (keep, junk, play next, completed). Junk scoring and the planned card triage mode build on them.
- **Organization:** "where does this app belong, and do I want to see it?" Collections overlap (Coop, Single Player, a friend's name), and hiding isn't only for junk. Playtests, test servers, dedicated servers and SDKs aren't junk, but the user wants them in their own collection or out of sight.

Findings from the client (details in [steam-integration.md](../steam-integration.md#steam-client-devtools)):
- The client knows 677 apps for this account; `GetOwnedGames` returns 408. The difference is mostly tools (dedicated servers, SDKs, benchmarks), which the Web API never lists.
- Every app overview carries a type (`app_type`: game, tool, demo, beta/playtest, soundtrack, ...), the parent game for playtests and servers, the purchase time, review scores and the size on disk.
- Ended playtests are listed by `GetOwnedGames` but not by the Steam library: the client knows them by ID, but they appear nowhere, not even in search. Hiding them or sorting them into collections is pointless, and they shouldn't land in triage as junk.

## Options considered

| Option | For | Against |
|---|---|---|
| Marks drive everything (current rules per mark) | Simple; already built | A playtest needs a mark it doesn't deserve to get hidden; can't express overlapping collections |
| **The app as an editor for Steam's own organization: read a snapshot, edit locally as pending changes, apply in batches** | One source of truth (Steam); works with collections made in Steam, on other machines or the Deck; the app adds bulk editing, previews and automation on top | Needs debug mode to read and to apply; pending changes can go stale when Steam changes in between |
| App-owned collections or labels, pushed to Steam | Full control in the app; works offline | Two collection systems; conflicts with every change made in Steam itself; which side wins? |

## Decision
Steam stays the source of truth for collections and hidden status. The app is a better editor for it:

1. **Client snapshot.** "Read from Steam" stores what the client knows: every app (type, parent, whether it's in the library, purchase time, review score, size), the hidden set and all collections (static and dynamic, with their apps). It's stored locally, so the app can show it while Steam isn't in debug mode, together with when it was read.
2. **Pending changes.** Edits in the app are queued, not applied: hide or unhide, add to or remove from a collection, create, rename or delete a collection. Several edits to the same app and collection collapse into the last one. The queue is stored, so it survives a restart.
3. **Apply.** With Steam in debug mode, the app reads the current state, shows the difference between it and the queue as a preview, applies what's still needed, reads back and reports anything Steam didn't take. Applied changes leave the queue.
4. **Automations instead of mark rules.** A rule has a condition (a mark, or an app kind such as playtest, test server, tool or server, demo or soundtrack) and actions (hide, unhide, add to a collection). Running them adds pending changes; they never apply directly and never remove anything. Presets: junk → hide; tools and servers → hide; active playtests and test servers → "Playtests" and hide. The rules per mark built for [0004](0004-write-via-steam-client-devtools.md) become the first automations.
5. **Marks stay the triage axis**, unchanged. Apps that aren't in the Steam library (ended playtests) and tools are left out of triage by default.

Removals (from a collection, deleting a collection) are allowed only as explicit edits the user made and confirmed in the preview, never from an automation. Nothing here touches the account itself ([0005](0005-never-delete-from-account.md)).

The Web API stays the baseline for the library ([0003](0003-read-library-via-steam-web-api.md)), because it works without debug mode. The client snapshot adds to it, joined by app ID.

## Consequences
- The library table grows: app kind, hidden in Steam, collections, "not in the Steam library". It also shows apps the Web API doesn't list (tools), from the snapshot.
- A pending-changes indicator is visible everywhere, with a review-and-apply page. The current "Sync to Steam" page turns into that page plus the automations.
- Apply is diff-based against fresh state, so a stale queue is harmless: changes Steam already has are skipped, and the preview shows what's left.
- The client calls this needs were verified on 2026-12-05: `RemoveApps` (needs overview objects, like `AddApps`), renaming through `displayName` (keeps the ID), `appStore.allApps` (complete, includes hidden apps), and `GetAppOverviewByAppID` for owned apps the library doesn't list. Details in [steam-integration.md](../steam-integration.md#steam-client-devtools).
- The snapshot holds about 700 overviews. Together with enrichment, this is the moment to reassess JSON storage ([0011](0011-desktop-storage.md)).
- Purchase times and review scores from the client feed junk scoring without extra requests (for example, many games bought at the same second point to a bundle).

## Action items
- [x] Spike: `RemoveApps`, renaming a collection, `appStore.allApps`, what overviews say about apps missing from the library ([roadmap](../roadmap.md#slice-2-organize-the-library-through-the-steam-client-done))
- [x] Client snapshot, stored and shown in the library table (read only)
- [x] Pending changes, bulk actions in the table, review-and-apply page
- [x] Collections management (create, rename, delete), see [0014](0014-collection-edits-refer-to-steam-ids.md)
- [x] Automations with conditions on marks and app kinds, presets (built 2026-12-06). The presets differ from point 4: the former rules per mark come first, then playtests and test servers → hide, off by default. There is no tools preset and no "Playtests" collection; users can add both as automations.
