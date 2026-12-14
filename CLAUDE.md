# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

backlog-exorcist is a desktop helper for Steam libraries: separate junk from genuinely good games, organize the library, and play what you already own. Plans and status are in `docs/roadmap.md`, decisions in `docs/adr/`, and Steam API and client findings in `docs/steam-integration.md`. Read the roadmap before starting a slice. When a decision changes, add or supersede an ADR instead of editing history.

## Commands

Development is native Windows (PowerShell), Node 26.14 (`.nvmrc`), pnpm 12. Not WSL.

```sh
pnpm check                      # lint + typecheck + all tests
pnpm lint                       # ESLint: type-aware for .ts; .vue gets Vue rules + syntax-level TS (types via vue-tsc)
pnpm typecheck                  # tsc --noEmit in every workspace package, plus scripts/ and apps/desktop/demo/
pnpm test                       # vitest run (all projects)
pnpm vitest run --project core  # one project (core, adapters, scripts)
pnpm vitest run packages/core/test/web-api.test.ts
pnpm vitest run -t "never leaks the API key"
pnpm check:docker               # same checks in a clean Linux container
pnpm bx <command>               # dev CLI against the real Steam API (connect, refresh, enrich, achievements, summary, list, mark)
pnpm desktop                    # Tauri dev: Nuxt on 127.0.0.1:3210 + Rust app window
pnpm demo                       # the app in a browser with demo data, no Steam or Rust (127.0.0.1:3211)
pnpm e2e                        # end-to-end tests (Playwright) against the generated demo, installed Edge/Chrome
pnpm screenshots                # docs/screenshots/ and the guide's pictures (public/guide/) from the demo, through the installed Edge
pnpm desktop:build              # release build and installers for this OS (no updater files; CI makes those)
pnpm desktop:build:linux        # AppImage + deb via Docker, output in dist/linux/
pnpm test:rust                  # cargo test for src-tauri (not part of pnpm check / Docker; needs `pnpm --filter @backlog-exorcist/desktop generate` once)
pnpm version:set 0.2.0          # the app version in apps/desktop/package.json, Cargo.toml and Cargo.lock; dates its CHANGELOG.md section
node scripts/changelog.ts notes 0.2.0   # a version's release notes, as the release workflow takes them
pnpm --filter @backlog-exorcist/desktop demo:capture   # refresh the demo's store data (needs the key)
# live read-only check against Steam in debug mode (from apps/desktop/src-tauri):
# cargo test steam_client -- --ignored --nocapture
```

`pnpm bx` and `demo:capture` need `STEAM_API_KEY` in `.env`; `pnpm bx` stores data as JSON in `./data/`. Both are gitignored.

Releases ([ADR 0021](docs/adr/0021-windows-releases-from-tags.md)): write the version's section in `CHANGELOG.md` (for users: what changed for them), `pnpm version:set X.Y.Z`, commit, push tag `vX.Y.Z`. `.github/workflows/release.yml` checks the tag against the version, takes the CHANGELOG section as the release text (and fails without one), runs the checks and builds the NSIS installer and updater files into a draft release. The About page shows the same notes, bundled at build time (`nuxt.config.ts`, `ReleaseNotes.vue`). `ci.yml` runs `pnpm check`, the Rust tests and `pnpm e2e` ([ADR 0028](docs/adr/0028-end-to-end-tests-against-the-demo.md)) on every push to main and every PR; a newer push cancels the run it replaces.

## Architecture

Hexagonal monorepo ([ADR 0002](docs/adr/0002-platform-free-core-with-ports.md)):

- `packages/core`: all domain logic. It must not import Node built-ins, Tauri, Vue/Nuxt or `@backlog-exorcist/adapters`; ESLint enforces this. Its only connections to the outside world are the ports in `src/ports.ts` (`HttpClient`, `KeyValueStorage`, `Clock`, `SteamWebApi`, `SteamClientBridge`). Test fakes are exported from `@backlog-exorcist/core/testing`.
  - `createLibraryService()` (`library/service.ts`) loads the library, enriches it in the background (store data, licenses, achievements, each only when due) and joins everything into `getLibrary()`'s entries. `LibraryRepository` stores each kind of data under its own versioned key (`*.v1`) and treats corrupt data as absent.
  - `createSteamSyncService()` (`sync/service.ts`) is the write side: a queue of pending changes to games (`sync/changes.ts`) and to collections (`sync/edits.ts`, by Steam's collection ID, [ADR 0014](docs/adr/0014-collection-edits-refer-to-steam-ids.md)), diffed against fresh client state (`planChanges`), applied, then read back to verify. The play status (`sync/status.ts`) adds to the queue. Rules (`sync/automations.ts`, "automations" in the code: hide or unhide, add to one collection, remove from another, never from a play status, [ADR 0025](docs/adr/0025-rules-can-remove-from-a-collection.md)) apply continuously: `pending()` joins the stored queue with what enabled rules ask for, computed from the current library and never stored, minus exceptions for discarded rule changes (`sync/pending.ts`, `sync.rule-exceptions.v1`, [ADR 0023](docs/adr/0023-rules-apply-continuously.md)). Each pending item has an origin (you, a status, a rule).
  - Steam is the source of truth for hidden status and collections; there are no app-side collections ([ADR 0012](docs/adr/0012-steam-is-the-source-of-truth-for-organization.md)). Marks are the local verdict, Keep or Junk; play status is an opt-in group of Steam collections ([ADR 0017](docs/adr/0017-verdict-marks-and-a-status-group.md)). The junk likelihood is a sum of weighted signals with a reason each, a suggestion only (`domain/junk.ts`, [ADR 0018](docs/adr/0018-explainable-junk-score.md)).
  - `ActivityLog` (`activity/log.ts`, `activity.v1`, [ADR 0026](docs/adr/0026-local-activity-log-and-scrubbed-diagnostics.md)) records applies with origins, user-started syncs, marks, rule and status edits and errors, through the services; `diagnosticsReport()` and `scrub()` build the bug report block. Events never hold the key, URLs or the profile.
  - Backups (`backup/backup.ts`, [ADR 0027](docs/adr/0027-backups-of-the-users-decisions.md)) copy the decision keys (`BACKUP_KEYS`: marks, profile, status group, rules, exceptions, pending changes, collection edits) plus the theme; import replaces after `previewImport()`. A new decision key belongs in `BACKUP_KEYS`.
  - Achievements come from the Player service, counted by the sets the user can earn ([ADR 0016](docs/adr/0016-achievement-sets-from-the-player-service.md)). How a game was obtained comes from the client's license flags (`domain/ownership.ts`), logos from the client (`domain/logo.ts`).
- `packages/adapters`: port implementations, one export per platform: `./node` (fetch, file storage, key from env) and `./tauri` (Rust commands).
- `apps/cli`: wires the Node adapters into core.
- `apps/desktop`: Nuxt 4 SPA (`ssr: false`, Nuxt UI) plus `src-tauri`. `app/lib/services.ts` connects the Tauri adapters to core, or in demo mode the fakes from `demo/`, in `initServices()` run by `plugins/00.services.client.ts` before mounting (never a top-level `await`: it deadlocks the production demo build); pages use the `useLibrary()` composable. Pages are Library, Organize (play status, collections, rules) and Settings, plus Activity (`pages/activity.vue`, from About and the search; uncaught interface errors are recorded by `plugins/errors.client.ts`), Guide (`pages/guide.vue`, pictures in `public/guide/` from `pnpm screenshots`) and About (version, update check, privacy, license) in a second group at the bottom of the sidebar; Ctrl+K opens a search over games, pages and actions (`AppSearch.vue`, Nuxt UI's `UDashboardSearch`; a picked game opens through `useGameRequest()`); everything waiting for Steam is in the outbox (`SteamOutbox.vue`, opened from the sidebar on every page; `usePendingChanges()` holds its state, `useRules()` the rules), [ADR 0024](docs/adr/0024-one-outbox-for-steam-changes.md).
  - **Demo mode** (`BX_DEMO=1` at build time via `demo/demo.env`): `demo/services.ts` runs the real services on fake ports, a Web API answering from `demo/capture.json` (public store data captured by `demo/capture.ts`) and core's `FakeSteamClientBridge`, with the made-up user from `demo/games.ts`. A normal build drops it (`__BX_DEMO__` is `false`). The demo builds into `.nuxt-demo`, so it runs next to `pnpm desktop`. New features that read new data need it in the demo too, or the screenshots go stale.
  - The Rust side has exactly these jobs: `kv_*` file storage, `api_key_*` keychain commands (no command returns the key), `steam_get`, which accepts only `https://api.steampowered.com` URLs without a key and adds the key ([ADR 0007](docs/adr/0007-desktop-api-key-stays-in-rust.md)), `open_in_steam`, which takes a numeric app ID and builds the `steam://` URL itself, `open_data_folder`, which takes nothing and opens the app's own data folder, `backup_save` / `backup_open` / `backup_auto` (`backup.rs`), which move backups through the system dialogs (the dialog plugin is used from Rust only) and into `data/backups/`, writing only text that is a backup of this app, `steam_client_*` (`steam_client.rs`), which talks to the Steam client's devtools on 127.0.0.1:8080 with fixed scripts and takes only app IDs, a collection name or a user collection ID ([ADR 0004](docs/adr/0004-write-via-steam-client-devtools.md)), and `steam_client_restart` (`steam_restart.rs`), which takes only a bool and closes and restarts Steam with or without debug mode ([ADR 0013](docs/adr/0013-app-restarts-steam-for-debug-mode.md)). Besides the opener, two plugins: the updater (GitHub Releases, signature checked against the public key in `tauri.conf.json`) and process (restart after an update), [ADR 0022](docs/adr/0022-updater-and-unsigned-windows-builds.md); `useAppUpdate()` checks once after start, never in dev or demo mode. JS's opener scope stays at http(s)/mailto/tel; widen it only through a Rust command like `open_in_steam`. Everything else belongs in core.
- Component look and feel goes into Nuxt UI theme overrides in `apps/desktop/app/app.config.ts` (`ui.<component>.slots/variants`), not into repeated `class`/`ui` props. Pages keep only layout classes. Global CSS in `app/assets/css/main.css` is for things Nuxt UI doesn't cover (color-scheme, scrollbars, bundled fonts). The colors in `app.config.ts` are defaults: the sidebar's `ThemePicker` lets the user override primary/neutral color, radius and font at runtime (`composables/useTheme.ts`, stored in localStorage as `bx.theme.v1`, applied by `plugins/theme.client.ts`). Fonts are bundled via `@fontsource-variable/*`, never loaded from the network.
- Icons are bundled at build time (`@nuxt/icon`, provider `none`); the scan finds `i-lucide-*` names in `.vue` and `.ts` files under `app/`. An icon name built at runtime from parts isn't found and doesn't render.
- The webview CSP in `tauri.conf.json` allows images only from the Steam CDNs; nothing is fetched at runtime except Steam images. New external hosts need a CSP entry.
- Workspace packages export their `.ts` sources directly. There's no build step for internal packages, and Node 26 runs the CLI's and scripts' `.ts` files natively.

## Rules that are easy to break

- **TypeScript is pinned to `~6.0`** because typescript-eslint doesn't support 7 yet. Don't upgrade it ([ADR 0008](docs/adr/0008-typescript-toolchain.md)).
- **`erasableSyntaxOnly` is on:** no enums, namespaces or constructor parameter properties (`constructor(private x)`). Node's type stripping rejects them at runtime. Use `#private` fields.
- **Imports use explicit `.ts` extensions.** `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature` are on: use `obj['key']` for index signatures.
- **The API key travels in request URLs.** Never log URLs, and never put the original fetch error into `SteamApiError` (not even as `cause`). `web-api.test.ts` checks this. Never print `.env` or the key in commands either. Adapters follow the same rule ([ADR 0006](docs/adr/0006-api-key-never-logged.md)). In the desktop app, the key stays on the Rust side and never reaches JS ([ADR 0007](docs/adr/0007-desktop-api-key-stays-in-rust.md)).
- **Never any automated removal from the account** ([ADR 0005](docs/adr/0005-never-delete-from-account.md)). Hiding is the reversible action, and every write needs a preview and confirmation. Writes go through the Steam client's devtools ([ADR 0004](docs/adr/0004-write-via-steam-client-devtools.md)), from Rust only, through narrow commands; never a command that evaluates JS sent from the webview. The verified client calls and their traps (for example `AddApps` ignoring bare app IDs) are in `docs/steam-integration.md`.
- **Steam's API quirks are handled in `parseOwnedGames`:** a private profile returns HTTP 200 with `{"response":{}}` (mapped to `private-profile`), and `rtime_last_played: 0` means never played. Image URLs come from `IStoreBrowseService/GetItems` (hashed paths); never build image URLs by hand except through `legacyImageUrls` as a fallback. Add new recorded responses as fixtures in `packages/core/test/fixtures/`, with fake IDs and keys.
- **The app identifier `de.mhelbich.backlog-exorcist` never changes** ([ADR 0020](docs/adr/0020-app-identifier.md)): it names the data folder and the keychain entry (`keychain.rs` repeats it).
- **The product name `Backlog Exorcist` keys the Windows install** (folder, Start menu shortcut, uninstall entry): changing it again needs a cleanup in `src-tauri/windows/installer-hooks.nsh` like the one for the old name `backlog-exorcist`, or users end up with two installs. The `.exe` stays `backlog-exorcist.exe` (`mainBinaryName`).
- **The updater's private key never enters the repository** ([ADR 0022](docs/adr/0022-updater-and-unsigned-windows-builds.md)); it lives in GitHub secrets. Updater files are built only in CI (`tauri.release.conf.json`).
- **Check installed tool versions before installing anything.** The user runs admin installs themselves. New npm packages must be older than pnpm's minimum release age; pin an older version instead of adding an exemption.
