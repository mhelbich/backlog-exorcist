# Roadmap

The work is cut into vertical slices. Each slice ends with something runnable. Decisions behind the slices are in [adr/](adr/README.md).

## Goal
A desktop helper app for Steam libraries. It separates giveaway and bundle junk from genuinely good games. It organizes the library: hides the junk and puts games into collections. And it helps the user play what they already own instead of buying new games.

## Slice 1: running stack, library in, local marks (done)

- [x] pnpm monorepo, git, strict TypeScript, ESLint, Vitest
- [x] core: turn a profile URL, custom URL name or SteamID64 into a SteamID
- [x] core: load owned games from the Web API, store a snapshot
- [x] core: local Keep / Junk / Play next / Completed marks, set on several games at once, kept across refreshes
- [x] Node adapters (fetch, file storage, key from `.env`) and a dev CLI (`pnpm bx`)
- [x] Docker image for lint, typecheck and tests
- [x] `apps/desktop`: Tauri 2 + client-only Nuxt (Nuxt UI)
- [x] Tauri adapters: file storage ([ADR 0011](adr/0011-desktop-storage.md)), Steam requests with the key added on the Rust side ([ADR 0007](adr/0007-desktop-api-key-stays-in-rust.md))
- [x] Settings page: profile, and the API key saved to the OS keychain (shown as "saved", never displayed)
- [x] Library table: sort, filter, search, playtime, cover images, marks on several games at once
- [x] Lint `.vue` files (eslint-plugin-vue, syntax-level TS rules; types via vue-tsc)
- [x] App icon (`src-tauri/icons/app-icon.svg`)
- [x] Docker image for the Linux build: `pnpm desktop:build:linux` ([ADR 0010](adr/0010-release-builds.md))

Out of scope: any write to Steam.

## Slice 2: organize the library through the Steam client (done)

Decided in [ADR 0012](adr/0012-steam-is-the-source-of-truth-for-organization.md): Steam is the source of truth for collections and hidden status. The app reads a snapshot, edits it as pending changes and applies them in batches.

- [x] Spike from [ADR 0004](adr/0004-write-via-steam-client-devtools.md): hiding, collections and reading work through the client's devtools; "Mark as private" doesn't ([findings](steam-integration.md#steam-client-devtools))
- [x] Image URLs from `IStoreBrowseService/GetItems` (the old header URLs 404 for newer games)
- [x] `SteamClientBridge` over the client's devtools, connected from the Rust side: read hidden status and collections, hide games and fill collections, always with a preview and confirmation. "Sync to Steam" page with editable rules per mark (hide/unhide, a collection), preset: junk → hidden, play next → unhidden and in "Play next", completed → in "Completed", keep → nothing. Additive only, verified by reading back. It guides the user into debug mode and checks that the client API is still there first.
- [x] Spike: `RemoveApps` and renaming work (both need care, see [findings](steam-integration.md#steam-client-devtools)); `appStore.allApps` is complete; ended playtests have overviews but aren't listed
- [x] Client snapshot: "Read from Steam" stores every app (type, parent, in the library or not, purchase time, review score, size), the hidden set and collections (`steam.client.v1`). The library table shows kind, hidden and collections, with filters (games to triage, all apps, playtests and tools, hidden, not in the library, by collection). Ended playtests, tools and test servers stay out of triage. Free licenses the Web API leaves out and Family Sharing games (badge and filter) are triaged too.
- [x] Pending changes: a "Steam" menu for selected games in the table (hide, unhide, add to an existing or new collection, remove from one) queues changes (`sync.pending.v1`, the last edit per app and collection wins, edits the snapshot already shows are dropped). Pending changes show as badges in the table and as a count in the header. The Steam page lists the queue, reviews it against fresh state (already done, can't be applied, to write), applies in a batch and reads back; applied changes leave the queue, failed ones stay. The mark rules now queue changes instead of writing directly.
- [x] Collections page: create, rename and delete collections as queued edits that refer to Steam's collection IDs ([ADR 0014](adr/0014-collection-edits-refer-to-steam-ids.md), `sync.collection-edits.v1`); queued game changes follow renames and deletes. Dynamic collections and Favorites are shown read only. The Steam page reviews and applies them with the game changes: creates and renames first, deletes last.
- [x] Automations on the Steam page: conditions on marks and app kinds (playtest, test server, tool or server, demo, soundtrack, ...), actions hide, unhide, add to a collection (`sync.automations.v1`). Running one, or all enabled ones, adds pending changes with a count of what is new; they never remove anything. Presets: the former rules per mark (which a user's saved rules replace) and "playtests and test servers → hide", off by default.
- [x] Restart Steam in debug mode and back from the Steam page ([ADR 0013](adr/0013-app-restarts-steam-for-debug-mode.md)): closes Steam with `-shutdown`, starts it with or without `-cef-enable-debugging`, waits until the client is ready. Verified on Windows; built for Linux but not verified there yet. The manual steps stay as a fallback.
- [x] Storage reassessed ([ADR 0011](adr/0011-desktop-storage.md#reassessment-2026-12-06)): JSON files stay through slice 3; `kv_get` returns raw bytes, which made reads up to 4.5 times faster. SQLite only when a real library loads slower than about 200 ms, a feature needs history, or one value passes about 10 MB.

## Slice 3: enrichment, scoring, triage (done; follow-ups under Next)

- [x] Library table virtualization (found in the storage reassessment): `UTable`'s `virtualize` renders only the rows in view, with fixed column widths so they don't jump while scrolling. On a 12x library (6,036 rows) the page opens in about 0.5 s instead of 12 s, clearing a search takes 0.13 s instead of 11.8 s, and scrolling stays at about 60 fps.
- [x] Store data enrichment: tags, categories, review summary, developers, publishers, release date and short description per app from GetItems, plus tag and category names (`store.details.v1`, `store.names.v1`, separate from the snapshot). Fetched in the background after loading, Refresh and Read from Steam, only for apps without data or with data older than 7 days: 685 apps in 14 requests, a few seconds. The library shows the top tags under each name, a sortable Reviews column and a tag filter; `pnpm bx enrich` does the same from the CLI.
- [x] Metacritic column: the critic score from the client snapshot (`metacritic_score`), sortable, colored in Metacritic's bands, next to the Steam reviews rather than combined with them: only 197 of 506 games have one, and the two differ by up to 30 points either way. The client's review percentage is now the one without review bombs (5 of 464 games differ, by at most 5 points).
- [x] Achievements ([ADR 0015](adr/0015-achievements-from-the-web-api.md)): totals for every game (batched, daily), lists and global shares for played games, fetched again when played since (`achievements.v1`). The library shows unlocked of total with a medal at 100%, a filter (100%, almost there, started without multiplayer-bound ones left, ...) and per game what's left, most common first, with the ones that may need other players flagged. Games marked private in Steam show as private. Runs in the background after store data; `pnpm bx achievements` from the CLI.
- [x] Achievement Sets ([ADR 0016](adr/0016-achievement-sets-from-the-player-service.md)): per game from the Player service (`GetUserAchievements`, `GetGameAchievements` only when the schema hash changed). 100% counts achievements in sets the user can earn: DLC sets they don't own and archived achievements are left out and reported. The tooltip lists the sets, the detail view groups by set and shows progress counters. Live: 183 games in 26.5 s; Outer Wilds 2/17 without the DLC set, Left 4 Dead 2 in four base sets.
- [x] Layout reworked: an app shell from Nuxt UI's dashboard components (sidebar with navigation and library/Steam/background status, one panel per page); the library has view tabs with counts (to triage, never played, play next, almost 100%, all apps, more in a menu), one filter popover with removable chips, a column menu, an edge-to-edge table (mark as a stripe, status icons by the name, reviews and Metacritic in one Score column) and a floating bar for the selection.
- [x] Game details: a slideover from the cover or name (a click elsewhere in the row still selects), with the store's library hero art, scores, facts, description, tags, modes, marks, the Steam menu and the achievements by set. Hero art comes from `GetItems` (`library_hero`) and is stored with the other image URLs; never from the old unhashed URL, which serves outdated art.
- [x] Verdict and status ([ADR 0017](adr/0017-verdict-marks-and-a-status-group.md)): marks are Keep and Junk only; play status is an opt-in group of Steam collections (recommended: Playing, Play next, On hold, Completed, Dropped), set up on the Collections page, exclusive (setting one queues the move out of the others), with a Status column, status views and menus in the selection bar, row menu and details. Automations moved to the Collections page; the Play next and Completed presets are gone.
- [x] Game details polish: the library logo over the hero art where Steam places it (read per game from the Steam client in debug mode, `steam.logos.v1`, looked up again after 30 days; the name shows until then), and one Sync button for the Web API and the Steam client read, which is skipped with a note when Steam isn't in debug mode.
- [x] How obtained and prices: an Obtained column and filter (paid, claimed free, free to play, Family Sharing) from the client's license flags, checked in the background after a Steam read (`steam.ownership.v1`); a Price column with today's store price and discount for the store country Steam reports; the toolbar adds what the shown games would cost today at regular prices, giveaways, free games and Family Sharing left out. Store, key and gift purchases look the same in the flags; what was paid would need the purchase history.
- [x] Delisted games: the store's `unlisted` flag and apps it no longer knows mark games as no longer in the store (an icon by the name, a view under More, "Delisted" in the Price column and the details, a Steam store filter); 74 games on the developer's library. Games only blocked in the store country aren't delisted: their tags and reviews come from the US store, and the Price column says "Not sold here" (25 games).
- [x] Filters pick several values: checkbox groups in the filter panel (one of the checked options within a group, all groups together), collections and tags as multi-select menus. Nested selects are gone: Reka's Select is modal and turned off pointer events on the panel while open.
- [x] Junk likelihood ([ADR 0018](adr/0018-explainable-junk-score.md)): a score from weighted signals with a reason each (how it was obtained, the store, reviews, achievement farms, playtime), tuned on the developer's library ([findings](steam-integration.md#junk-score-tuned-2026-12-08)). No column: a filter group, a toolbar button that sorts most likely junk first, and the reasons in the game details. A suggestion only; marked games have none.
- [x] Triage: a Triage button in the library goes through the shown games without a mark in the details panel, most likely junk first, so the play status, Steam menu and achievements are right there. Progress on top, keys at the bottom: ← Junk, → Keep, ↓ skip, ↑ undo, O to open in Steam, Esc to end; the panel's Keep and Junk buttons count too. Locked while it runs; a summary at the end can continue or undo. The deck is fixed when it starts; marks are written one after another. A separate full-screen card was tried first and dropped: it showed the same as the details. Number keys for the play status were left out.
- [x] Details show what a game looks like: the store's trailer previews and screenshots, one large with thumbnails below; when the window has room, the gallery sits beside the panel, over the dimmed library. The panel can be resized from its left edge (remembered; a double click resets it). Scrollbars app-wide are thin, rounded and without a track.

## Release (done)

Decided in [ADR 0019](adr/0019-gpl-3-license.md) to [ADR 0022](adr/0022-updater-and-unsigned-windows-builds.md).

- [x] License GPL-3.0, app identifier `de.mhelbich.backlog-exorcist`
- [x] One app version (`apps/desktop/package.json`), `pnpm version:set` keeps `Cargo.toml` in step
- [x] Updater: plugin, release config, a notice in the app (checked once after starting, installed on a click); key generated by the developer
- [x] Demo mode with seed data and a screenshot script for the README: `pnpm demo` runs the app in a browser with a made-up library of real games (store data captured once by `pnpm --filter @backlog-exorcist/desktop demo:capture`), `pnpm screenshots` writes `docs/screenshots/`
- [x] README for users (features, screenshots, install, SmartScreen, privacy), CLAUDE.md trimmed
- [x] GitHub Actions: checks on push and PR, a draft release from a `v*` tag, Dependabot
- [x] v0.1.0 released 2026-12-11; v0.2.0 (slice 4, help and navigation) and v0.2.1 (the name "Backlog Exorcist" in Windows) 2026-12-14. The updater went from 0.1.0 to 0.2.0 and 0.2.0 to 0.2.1. Release notes: [CHANGELOG.md](../CHANGELOG.md)

## Slice 4: one flow from triage to Steam (done, v0.2.0)

Found testing v0.1.0: marks reach Steam only after "Queue enabled" on another page, while status changes queue at once, and the review is a page of its own. Decided in [ADR 0023](adr/0023-rules-apply-continuously.md) and [ADR 0024](adr/0024-one-outbox-for-steam-changes.md).

- [x] Rules apply continuously: their changes are computed from the current marks and the last Steam read, next to the stored queue; unmarking takes them back; discarding one stores an exception; no run button
- [x] An outbox panel on every page (connection, pending changes by origin, review and apply) instead of the Steam page
- [x] Collections becomes Organize: play status, collections, rules
- [x] Triage and details show what a mark will do in Steam (a Steam icon on Keep and Junk, the details in a tooltip)
- [x] Rules can also remove games from a named collection, not from a play status ([ADR 0025](adr/0025-rules-can-remove-from-a-collection.md)): "Junk → hide, remove from "Games"" mirrors "Keep → unhide, add to "Games""
- [x] Demo, screenshots and README; the triage summary offers the review
- [x] Release notes for v0.2.0: the junk rule now shows its hides as pending right away

## Help and navigation (done, v0.2.0)

- [x] Guide page: how the app works, section by section (getting started, library, the wheel, triage, play status, rules, the outbox, keys), with cropped pictures of the demo as WebP (`pnpm screenshots` writes them to `public/guide/`); the welcome links to it
- [x] About page: version, a manual update check, release notes, GitHub and issues; privacy and safety (data folder with a button that opens it, the key in the keychain, who the app talks to, debug mode); license and credits. Guide and About sit in a second group at the bottom of the sidebar
- [x] Search (Ctrl+K, Nuxt UI's dashboard search): games (opens their details), pages and actions (review changes, sync)
- [x] Activity and diagnostics ([ADR 0026](adr/0026-local-activity-log-and-scrubbed-diagnostics.md)): what the app did and when (applies with origins, syncs, marks, rules, errors), 90 days; the game details show their last Steam change; "Copy for a bug report" with a scrubbed block; uncaught interface errors become a toast; a GitHub issue form
- [x] Backup and import ([ADR 0027](adr/0027-backups-of-the-users-decisions.md)): marks, status group, rules and exceptions, pending changes, profile and theme in one JSON file through the system dialogs; import replaces after a preview; a daily copy in `data/backups/` when something changed, the newest seven
- [x] Release notes: `CHANGELOG.md` is the one source; About shows "What's new" for the installed version with earlier ones folded, the release workflow uses the section as the release text and fails without one, `pnpm version:set` dates it
- [x] End-to-end tests ([ADR 0028](adr/0028-end-to-end-tests-against-the-demo.md)): Playwright against the generated demo in CI on every push and PR (library, rules and the outbox through apply, exceptions, removing from a collection, triage, search, every page), failing on page errors

## Next

Open follow-ups, roughly in order of how much they'd help:

- Status suggestions: Playing from recent playtime, Completed from 100% achievements, as rule conditions (reviewed in the outbox like any rule change)
- Achievements: skip single achievements so a game counts as done; a rule condition on 100%
- Junk likelihood: check the bands against the first 30 to 50 real marks ([ADR 0018](adr/0018-explainable-junk-score.md))
- Without an API key: the library and achievements from the Steam client, which the spike showed has everything ([findings](steam-integration.md#achievements-from-the-client-checked-2026-12-14)); only worth it for people who don't want a key
- Details: full trailers with sound (DASH/HLS only; needs a player library such as hls.js)

## Later

- "What to play tonight" picker (HowLongToBeat length, tags close to the most-played games)
- How each game was acquired, the rest: store, key or gift (only on the license page, which needs a logged-in store session; the license flags can't tell them apart) and bundle history (IsThereAnyDeal)
- A permanent removal list with links to the support page, behind an opt-in in several steps ([ADR 0005](adr/0005-never-delete-from-account.md))
- Linux and macOS installers in the release workflow, once verified there; code signing ([ADR 0022](adr/0022-updater-and-unsigned-windows-builds.md))

## Settled questions

- App identifier: `de.mhelbich.backlog-exorcist` ([ADR 0020](adr/0020-app-identifier.md))
- Naming: no "Steam" in the app name (Valve's branding rules); "for Steam" in the description is fine. The name is free on GitHub; nothing is published to npm or crates.io.
