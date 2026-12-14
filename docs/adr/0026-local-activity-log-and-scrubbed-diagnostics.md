# 0026. A local activity log, and diagnostics scrubbed for bug reports

- Status: Accepted
- Date: 2026-12-14
- Deciders: Matthias

## Context
Since rules apply continuously ([ADR 0023](0023-rules-apply-continuously.md)), the app changes Steam for reasons the user may not remember a week later, and Steam doesn't record why a game is hidden. Bug reports need the app's version, the Steam client's state and recent errors, without the API key, request URLs or anything identifying ([ADR 0006](0006-api-key-never-logged.md)).

## Options considered

| Option | For | Against |
|---|---|---|
| **An activity log of explicit events in core, plus a scrubbed report** | Readable for users ("why is this hidden?"); testable; only what's recorded on purpose can leak | Events have to be added where things happen |
| A technical log (log plugin, files, every request) | Complete | Request URLs carry the key; noisy; not useful to users |
| Nothing; ask for screenshots | Nothing to build | Bug reports without state or history |

## Decision
- `ActivityLog` in core (`activity/log.ts`, `activity.v1`), an optional dependency of the library and sync services. Recorded: applies (each written and failed change with its game name and origin, collection edits), syncs started by the user (owned games, Steam reads; the reads inside a review or an apply are not), marks (one entry per mark merged over five minutes), rule saves (merged), the status group, and errors from syncs, background work, applies and the interface (a Nuxt plugin for uncaught errors).
- Kept for 90 days, at most 2,000 entries. Recording never throws.
- Events hold game names and app IDs, never the key, URLs or the profile.
- `diagnosticsReport()` builds a Markdown block (version, platform, Steam client state, sizes, last errors, recent activity) and runs it through `scrub()`, which removes 32-character hex values, URL queries, SteamIDs and Windows user names. The user sees it before copying.
- An Activity page (reached from About and the search), a line in the game details with its last Steam change, and a GitHub issue form that asks for the block.

## Consequences
- New events need an entry in `ActivityEvent`, the parser and the page.
- Scrubbing is a second line of defense; ADR 0006 still applies to every error message.
