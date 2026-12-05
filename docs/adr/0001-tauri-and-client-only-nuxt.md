# 0001. Tauri 2 desktop app with client-only Nuxt

- Status: Accepted (built 2026-12-05)
- Date: 2026-12-04
- Deciders: Matthias

## Context
The app has to read and write local state, keep a secret, talk to Steam's HTTP APIs (which send no CORS headers) and later to the local Steam client's devtools ([0004](0004-write-via-steam-client-devtools.md)). Windows comes first, but the app should be cross-platform. The UI is mostly tables, plus a keyboard-driven card mode. Nuxt and TypeScript are the familiar stack; Rust isn't.

## Options considered

| Option | For | Against |
|---|---|---|
| **Tauri 2 + Nuxt (SPA)** | Small installers, system webview, keychain and HTTP through plugins, Rust side for anything the webview can't do | Needs Rust and the MSVC build tools; some features need custom Rust code |
| Electron + Nuxt | All TypeScript; Node in the main process can open the devtools WebSocket and make HTTP calls without CORS | Bundles Chromium (larger installers, more memory); more security setup (context isolation, IPC) |
| Wails (Go) + Nuxt | Small like Tauri | Go instead of Rust; smaller plugin ecosystem; no advantage over Tauri here |
| Plain web app / PWA | Nothing to install | Can't reach the local Steam client, the keychain, or Steam APIs without CORS headers. Rules out the core features. |

## Decision
- Tauri 2 for the desktop app.
- Nuxt for the UI, built as a static SPA (`ssr: false`, `nuxi generate`). No Nitro server routes in production; anything a server would do goes through Tauri plugins, Tauri commands or core.
- On Windows the app runs in WebView2, which is also what we develop against (native Windows, not WSL).
- The Rust side stays small but isn't empty. Expected custom code: proxying the devtools WebSocket ([0004](0004-write-via-steam-client-devtools.md)) and adding the API key to Steam requests ([0007](0007-desktop-api-key-stays-in-rust.md)).

## Consequences
- Small installers and the system's webview instead of a bundled Chromium.
- Building requires Rust and the MSVC build tools on Windows.
- If the Rust side grows well beyond a few commands, reconsider Electron, since its Node main process would cover those features in TypeScript.

## Action items
- [x] Set up `apps/desktop` with Tauri 2 + Nuxt ([roadmap, slice 1](../roadmap.md#slice-1-running-stack-library-in-local-marks-in-progress))
