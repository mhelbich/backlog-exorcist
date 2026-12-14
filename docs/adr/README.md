# Architecture decision records

Short records of decisions that are expensive to reverse. One decision per file, numbered. Numbers are never reused.
A superseded ADR stays in place: set its status to `Superseded by NNNN` and write a new one.

Status values:
- `Proposed`: agreed in principle, not built or not verified yet
- `Accepted`: built, or binding
- `Superseded`

If one part of a decision is built and another isn't, split it into two ADRs rather than giving one ADR a mixed status.

| # | Decision | Status |
|---|---|---|
| [0001](0001-tauri-and-client-only-nuxt.md) | Tauri 2 desktop app with client-only Nuxt | Accepted |
| [0002](0002-platform-free-core-with-ports.md) | pnpm monorepo with a platform-free core behind ports | Accepted |
| [0003](0003-read-library-via-steam-web-api.md) | Read the library through the Steam Web API | Accepted |
| [0004](0004-write-via-steam-client-devtools.md) | Write to Steam through the Steam client's devtools | Accepted |
| [0005](0005-never-delete-from-account.md) | The app never removes games from the Steam account | Accepted |
| [0006](0006-api-key-never-logged.md) | The API key is read only when needed and never logged | Accepted |
| [0007](0007-desktop-api-key-stays-in-rust.md) | In the desktop app the API key stays on the Rust side | Accepted |
| [0008](0008-typescript-toolchain.md) | TypeScript 6.0, erasable syntax only, Node runs .ts directly | Accepted |
| [0009](0009-docker-for-checks.md) | Docker for lint, typecheck and tests only | Accepted |
| [0010](0010-release-builds.md) | Release builds: Linux in Docker, Windows and macOS in CI | Superseded by 0021 |
| [0011](0011-desktop-storage.md) | Desktop storage: JSON files behind KeyValueStorage first | Accepted |
| [0012](0012-steam-is-the-source-of-truth-for-organization.md) | Steam is the source of truth for organization; the app edits it with pending changes | Proposed; point 4 superseded by 0023, removals by 0025 |
| [0013](0013-app-restarts-steam-for-debug-mode.md) | The app may restart the Steam client to switch debug mode | Accepted |
| [0014](0014-collection-edits-refer-to-steam-ids.md) | Collection edits refer to Steam's collection IDs; game changes keep names | Accepted |
| [0015](0015-achievements-from-the-web-api.md) | Achievement progress comes from the Web API, fetched incrementally | Accepted, per-game calls superseded by 0016 |
| [0016](0016-achievement-sets-from-the-player-service.md) | Achievements per game from the Player service, counted by achievable sets | Accepted |
| [0017](0017-verdict-marks-and-a-status-group.md) | Marks are the verdict; play status is an opt-in group of Steam collections | Accepted; page split superseded by 0024 |
| [0018](0018-explainable-junk-score.md) | Junk likelihood is an explainable sum of weighted signals, a suggestion only | Accepted |
| [0019](0019-gpl-3-license.md) | GPL-3.0 license | Accepted |
| [0020](0020-app-identifier.md) | App identifier `de.mhelbich.backlog-exorcist` | Accepted |
| [0021](0021-windows-releases-from-tags.md) | Windows releases from tags in GitHub Actions; Linux stays a local Docker build | Proposed |
| [0022](0022-updater-and-unsigned-windows-builds.md) | Tauri updater from the first release; Windows builds unsigned for now | Proposed |
| [0023](0023-rules-apply-continuously.md) | Rules apply continuously; their changes are derived, not queued | Accepted; "additive only" superseded by 0025 |
| [0024](0024-one-outbox-for-steam-changes.md) | One outbox for Steam changes, reachable from every page; Collections becomes Organize | Accepted |
| [0025](0025-rules-can-remove-from-a-collection.md) | Rules can remove games from a named collection | Accepted |
| [0026](0026-local-activity-log-and-scrubbed-diagnostics.md) | A local activity log, and diagnostics scrubbed for bug reports | Accepted |
| [0027](0027-backups-of-the-users-decisions.md) | Backups of the user's decisions, by hand and daily | Accepted |
| [0028](0028-end-to-end-tests-against-the-demo.md) | End-to-end tests against the generated demo, in CI | Accepted |

## Template

```md
# NNNN. Title

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD
- Deciders: …

## Context
## Options considered
## Decision
## Consequences
## Action items   (Proposed only; link roadmap items)
```
