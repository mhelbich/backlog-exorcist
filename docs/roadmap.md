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

## Slice 2: enrichment, scoring, triage, Steam client connection

- **First: the spike from [ADR 0004](adr/0004-write-via-steam-client-devtools.md#action-items).** Connect to the client's devtools, hide and unhide one game, read collections. Everything below about the client depends on it.
- [x] Image URLs from `IStoreBrowseService/GetItems` (the old header URLs 404 for newer games)
- Store data and review enrichment: extend the same GetItems request (reviews, tags, categories)
- Junk scoring from the signals in [steam-integration.md](steam-integration.md#junk-signals)
- Card triage mode, keyboard-driven: left = junk, right = keep, up = play next, down = completed. Same data as the table.
- `SteamClientBridge` over the client's devtools, connected from the Rust side: hide games and fill collections, always with a preview and confirmation. The UI guides the user into Steam's debug mode only while applying changes.
- Reassess desktop storage once enrichment data arrives ([ADR 0011](adr/0011-desktop-storage.md))

## Later

- "What to play tonight" picker (HowLongToBeat length, tags close to the most-played games)
- How each game was acquired (license page, needs a logged-in session) and bundle history (IsThereAnyDeal)
- A permanent removal list with links to the support page, behind an opt-in in several steps ([ADR 0005](adr/0005-never-delete-from-account.md))
- Windows and macOS installers from a GitHub Actions matrix; decide on code signing ([ADR 0010](adr/0010-release-builds.md))

## Open questions

- Final app ID: `dev.helbich.backlog-exorcist` is used for now. Changing it later moves the app data folder and the keychain entry.
- Whether the name is taken on GitHub, npm and crates.io
- Naming: don't use "Steam" in the app name (Valve's branding rules); "for Steam" in the description is fine
