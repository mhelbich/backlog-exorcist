# 0007. In the desktop app the API key stays on the Rust side

- Status: Accepted (built 2026-12-05)
- Date: 2026-12-05
- Deciders: Matthias

## Context
The desktop app needs to keep the key between sessions. The original idea was "OS keychain". But if core runs in the webview and builds request URLs itself, the key passes through JS anyway, wherever it's stored. Tauri 2 has no official keychain plugin: the official secure store is Stronghold, and keychain access comes from community plugins or the `keyring` crate.

## Options considered

| Option | For | Against |
|---|---|---|
| A. Keychain, but the webview reads the key and core builds URLs as it does now | No new Rust code; uses `createSteamWebApi` unchanged | The key sits in webview memory and passes through the HTTP plugin's IPC; any script running in the webview could read it |
| **B. Keychain via the `keyring` crate; a Tauri command adds the key to Steam requests on the Rust side** | The key never reaches JS | A small Rust command, plus a Tauri-specific `SteamWebApi` or `HttpClient` adapter |
| C. Stronghold plugin | Official Tauri plugin | A password-protected vault is more than one API key needs; still needs B to keep the key out of JS |
| D. Plain file in the app data folder | Simplest | Readable by any process running as the user |

## Decision
Option B: on the desktop, the key is stored with the `keyring` crate (Windows Credential Manager, macOS Keychain, Secret Service on Linux). JS can set or delete the key and ask whether one exists, but never read it back. Steam Web API calls go through a Tauri command that adds the key on the Rust side. The Tauri adapter in `packages/adapters` either implements `SteamWebApi` on top of that command or provides an `HttpClient` that is only used for Steam.

## Consequences
- Matches the "small Rust side" in [0001](0001-tauri-and-client-only-nuxt.md): one command for storing the key, one for Steam requests.
- `createSteamWebApi` stays the implementation for Node/CLI. The desktop either reuses its response parsing (`parseOwnedGames`) or gets it through a shared `HttpClient`, so behavior doesn't diverge.
- The settings page can only show "key saved", never the key itself.

## Action items
- [x] Settings page and keychain commands. Built as `steam_get` plus `api_key_status/set/delete`; core uses `createSteamWebApi({ apiKey: 'transport' })`, so the parsing is shared. ([roadmap, slice 1](../roadmap.md#slice-1-running-stack-library-in-local-marks-in-progress))
