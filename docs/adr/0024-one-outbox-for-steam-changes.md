# 0024. One outbox for Steam changes, reachable from every page; Collections becomes Organize

- Status: Accepted
- Date: 2026-12-14
- Deciders: Matthias
- Supersedes the page split in [ADR 0017](0017-verdict-marks-and-a-status-group.md) ("Automations move from the Steam page to the Collections page… The Steam page keeps the connection and the review and apply of the queue")

## Context
Changing Steam's organization is spread over two pages:

- **Steam:** the client connection (debug mode, restart) and the review and apply of pending changes.
- **Collections:** the play status group, collections (create, rename, delete) and the automations that feed the queue.

The rules that produce changes and the place where those changes wait are on different pages. Reviewing means leaving the library, even right after triage, which is where most changes come from. The connection to Steam is global state (it decides whether Sync reads the client and whether anything can be applied), but it is shown on one page only.

With [ADR 0023](0023-rules-apply-continuously.md), every change of intent shows up as pending at once. The pending list needs to be where the user is, not on a page of its own.

## Options considered

| Option | For | Against |
|---|---|---|
| Keep both pages, add hints and links | Least work | Two places stay; reviewing still means leaving the library |
| Merge Steam and Collections into one page with tabs | One place for everything Steam | Still a page to go to; configuration and a to-do list in one screen |
| **An outbox panel reachable from every page; the Collections page becomes Organize** | Review right where changes are made; configuration and pending work are clearly separate | A large panel to build; the Steam route goes away |

## Decision
- **Outbox.** A slideover, opened from the sidebar's Steam entry (with the pending count) and from the library, on every page. It contains:
  - the connection: whether Steam runs in debug mode, restarting it in and out of debug mode, and the reminder to switch back;
  - the pending changes, grouped by what they do (hide, unhide, add to or remove from a collection, collection edits), each labeled with its origin: you, a play status, or a rule by name;
  - discard per change (a rule change becomes an exception, [ADR 0023](0023-rules-apply-continuously.md)), discard all, and review and apply against fresh state as today.
- **The Steam page goes.** `/steam` opens the library with the outbox open, so old links and habits still work.
- **Collections becomes Organize** (`/organize`, `/collections` redirects): play status, collections and rules, in that order. It's configuration; the outbox is where its results wait.
- **The sidebar shows the connection**: the existing Steam line says whether Steam is in debug mode and opens the outbox.
- Nothing is applied without opening the outbox and confirming ([ADR 0004](0004-write-via-steam-client-devtools.md)).

## Consequences
- Triage → review → apply happens without leaving the library.
- The navigation shrinks to Library, Organize and Settings, plus the outbox.
- `steam.vue` moves into a component (`SteamOutbox.vue`); `usePendingChanges()` becomes the outbox's state, shared by the sidebar, the library and the panel.
- The README, the screenshots (`steam.png` becomes `outbox.png`, `collections.png` becomes `organize.png`) and the demo's screenshot script change with it.
- The outbox panel is wide on purpose: on small windows it covers the library, like the details panel.

## Action items
- [x] `SteamOutbox.vue` from `steam.vue`, opened from the sidebar and the library; `/steam` redirects
- [x] Organize page from `collections.vue`, rules renamed in the interface; `/collections` redirects
- [x] Sidebar Steam line: debug mode state, opens the outbox
- [x] README, screenshots and CLAUDE.md updated
