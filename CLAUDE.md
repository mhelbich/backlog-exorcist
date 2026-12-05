# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

backlog-exorcist is a desktop helper for Steam libraries: separate junk from genuinely good games, organize the library, and play what you already own. Plans and status are in `docs/roadmap.md`, decisions in `docs/adr/`, and Steam API and client findings in `docs/steam-integration.md`. Read the roadmap before starting a slice. When a decision changes, add or supersede an ADR instead of editing history.

## Commands

Development is native Windows (PowerShell), Node 26.14 (`.nvmrc`), pnpm 12. Not WSL.

```sh
pnpm check                      # lint + typecheck + all tests
pnpm lint                       # ESLint: type-aware for .ts; .vue gets Vue rules + syntax-level TS (types via vue-tsc)
pnpm typecheck                  # tsc --noEmit in every workspace package
pnpm test                       # vitest run (all projects)
pnpm vitest run --project core  # one package (projects: core, adapters)
pnpm vitest run packages/core/test/web-api.test.ts
pnpm vitest run -t "never leaks the API key"
pnpm check:docker               # same checks in a clean Linux container
pnpm bx <command>               # dev CLI against the real Steam API (connect, refresh, summary, list, mark)
pnpm desktop                    # Tauri dev: Nuxt on 127.0.0.1:3210 + Rust app window
pnpm desktop:build              # release build and installers for this OS
pnpm desktop:build:linux        # AppImage + deb via Docker, output in dist/linux/
pnpm test:rust                  # cargo test for src-tauri (not part of pnpm check / Docker)
```

`pnpm bx` needs `STEAM_API_KEY` in `.env` and stores data as JSON in `./data/`. Both are gitignored.

## Architecture

Hexagonal monorepo ([ADR 0002](docs/adr/0002-platform-free-core-with-ports.md)):

- `packages/core`: all domain logic. It must not import Node built-ins, Tauri, Vue/Nuxt or `@backlog-exorcist/adapters`; ESLint enforces this. Its only connections to the outside world are the ports in `src/ports.ts` (`HttpClient`, `KeyValueStorage`, `Clock`, `SteamWebApi`). The entry point for apps is `createLibraryService()` in `src/library/service.ts`. `LibraryRepository` serializes snapshots and marks into `KeyValueStorage` under versioned keys (`*.v1`) and treats corrupt data as absent. Test fakes are exported from `@backlog-exorcist/core/testing`.
- `packages/adapters`: port implementations, one export per platform (`./node` exists; `./tauri` is planned).
- `apps/cli`: wires the Node adapters into core.
- `apps/desktop`: Nuxt 4 SPA (`ssr: false`, Nuxt UI) plus `src-tauri`. `app/lib/services.ts` connects the Tauri adapters to core; pages use the `useLibrary()` composable. The Rust side has exactly four jobs: `kv_*` file storage, `api_key_*` keychain commands (no command returns the key), `steam_get`, which accepts only `https://api.steampowered.com` URLs without a key and adds the key ([ADR 0007](docs/adr/0007-desktop-api-key-stays-in-rust.md)), and `open_in_steam`, which takes a numeric app ID and builds the `steam://` URL itself. JS's opener scope stays at http(s)/mailto/tel; widen it only through a Rust command like this one. Everything else belongs in core.
- Component look and feel goes into Nuxt UI theme overrides in `apps/desktop/app/app.config.ts` (`ui.<component>.slots/variants`), not into repeated `class`/`ui` props. Pages keep only layout classes. Global CSS in `app/assets/css/main.css` is for things Nuxt UI doesn't cover (color-scheme, scrollbars).
- The webview CSP in `tauri.conf.json` allows images only from the Steam CDNs; icons are bundled at build time (no runtime fetches). New external hosts need a CSP entry.
- Workspace packages export their `.ts` sources directly. There's no build step for internal packages, and Node 26 runs the CLI's `.ts` files natively.

## Rules that are easy to break

- **TypeScript is pinned to `~6.0`** because typescript-eslint doesn't support 7 yet. Don't upgrade it ([ADR 0008](docs/adr/0008-typescript-toolchain.md)).
- **`erasableSyntaxOnly` is on:** no enums, namespaces or constructor parameter properties (`constructor(private x)`). Node's type stripping rejects them at runtime. Use `#private` fields.
- **Imports use explicit `.ts` extensions.** `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature` are on: use `obj['key']` for index signatures.
- **The API key travels in request URLs.** Never log URLs, and never put the original fetch error into `SteamApiError` (not even as `cause`). `web-api.test.ts` checks this. Never print `.env` or the key in commands either. Adapters follow the same rule ([ADR 0006](docs/adr/0006-api-key-never-logged.md)). In the desktop app, the key is planned to stay on the Rust side and never reach JS ([ADR 0007](docs/adr/0007-desktop-api-key-stays-in-rust.md)).
- **No writes to Steam before slice 2**, and never any automated removal from the account ([ADR 0005](docs/adr/0005-never-delete-from-account.md)). Hiding is the reversible action, and every write needs a preview and confirmation. The Steam client's devtools API is unverified until the spike in [ADR 0004](docs/adr/0004-write-via-steam-client-devtools.md) has run; don't build on it before then.
- **Steam's API quirks are handled in `parseOwnedGames`:** a private profile returns HTTP 200 with `{"response":{}}` (mapped to `private-profile`), and `rtime_last_played: 0` means never played. Image URLs come from `IStoreBrowseService/GetItems` (hashed paths); never build image URLs by hand except through `legacyImageUrls` as a fallback. Add new recorded responses as fixtures in `packages/core/test/fixtures/`, with fake IDs and keys.
- **Check installed tool versions before installing anything.** The user runs admin installs themselves.
