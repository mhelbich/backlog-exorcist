# 0002. pnpm monorepo with a platform-free core behind ports

- Status: Accepted
- Date: 2026-12-04 (built 2026-12-05)
- Deciders: Matthias

## Context
The same logic has to run in the Tauri webview, in Node (CLI, tests, Docker) and possibly elsewhere later. Tests must not need network access or a real API key.

## Options considered

| Option | For | Against |
|---|---|---|
| **Monorepo, core behind ports, adapters per platform** | Core is testable with fakes; the same logic runs in every app | More packages and wiring |
| A single app with logic in Nuxt composables | Less structure at the start | Logic tied to Vue and Tauri; tests need mocks of Tauri APIs; no CLI or Docker checks without the UI |
| Logic in Rust (Tauri commands) | One process owns all I/O | Slower iteration in an unfamiliar language; the CLI and tests would need Rust too |

## Decision
- `packages/core` holds pure TypeScript domain logic and use cases. It must not import Node built-ins, Tauri, Vue/Nuxt or the adapters package. An ESLint `no-restricted-imports` rule enforces this.
- Core reaches the outside world only through the ports in `packages/core/src/ports.ts`:
  - **Infrastructure ports** `HttpClient`, `KeyValueStorage` and `Clock` are implemented per platform in `packages/adapters`.
  - **Service ports** like `SteamWebApi` (and `SteamClientBridge` later) describe what core needs. `SteamWebApi`'s default implementation (`createSteamWebApi`) lives in core because it only needs `HttpClient`. Platforms may replace it, as [0007](0007-desktop-api-key-stays-in-rust.md) plans to.
- `packages/adapters` uses one export per platform (`./node` now, `./tauri` later).
- The apps (`apps/cli`, `apps/desktop`) connect adapters to core and own all UI and I/O setup.
- Core tests use in-memory fakes (`@backlog-exorcist/core/testing`) and recorded Steam responses.

## Consequences
- Core type-checks with `lib: ["ES2024", "DOM"]`, so web globals like `URL` and `AbortSignal` exist. That also makes `document` and other browser globals type-check, and the import rule doesn't catch them. Review has to keep DOM use out of core.
- Workspace packages export their `.ts` sources directly, so internal packages have no build step (see [0008](0008-typescript-toolchain.md) for the limits).
