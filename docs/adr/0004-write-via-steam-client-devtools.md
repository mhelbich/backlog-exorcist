# 0004. Write to Steam through the Steam client's devtools

- Status: Accepted (spike run 2026-12-05, Windows 11, current Steam client)
- Date: 2026-12-04, updated 2026-12-05
- Deciders: Matthias

## Context
Hiding games and managing collections are core features. The official Web API is read-only and has no endpoints for them ([steam-integration.md](../steam-integration.md)).

**Assumptions, as checked by the spike** (details in [steam-integration.md](../steam-integration.md#steam-client-devtools)):
- A1 ✅ Steam started with `-cef-enable-debugging` serves its devtools on `127.0.0.1:8080`. The client's main JS context is the target titled `SharedJSContext`.
- A2 ✅ `collectionStore.SetAppsAsHidden(appids, hidden)` hides and unhides games. The change is written to Steam's cloud storage (key `hidden`), the same as a click in the client. Collections can be created, filled, saved and deleted through `collectionStore` and the collection objects.
- A3 ✅ The same context reads user collections, the hidden collection and app details without an API key.
- A4 ❌ "Mark as private" can't be set this way. The client only reads the private set (`appStore.BIsAppPrivate`); it has no setter in `collectionStore`, `appStore` or `SteamClient.*`. Private status stays out of scope.
- A5 ❌ Steam starts its browser process with `--remote-allow-origins=*`, so connections with any Origin header are accepted, including from the webview. The endpoint that lists targets (`/json`) sends no CORS headers, though, so a web page can't find the target's WebSocket URL with `fetch`.

## Options considered

| Option | For | Against |
|---|---|---|
| **Devtools of the running client (Decky and Millennium do this)** | Changes apply live and sync like the user's own clicks | Unofficial; can break with Steam updates; needs debug mode (security cost, see below) |
| Edit `cloud-storage-namespace-1.json` while Steam is closed (Depressurizer does this) | No debug mode | Steam must be closed; cloud sync can overwrite the changes; undocumented format |
| No automation: the app shows a checklist and the user hides games by hand | No risk at all | Doesn't scale to hundreds of games, which is the point of the app |

## Decision
Write through the running client's devtools:
- The connection runs on the **Rust side** (a WebSocket client in Tauri commands) and sits behind a `SteamClientBridge` port in core. A5 turned out not to force this, but it's still the right place: the webview can't read `/json` (no CORS), and a webview with `connect-src ws://127.0.0.1:8080` would turn any script injection into full control of the logged-in client. Rust exposes only narrow commands (read the library state, hide or unhide app IDs, put app IDs into a named collection). No command evaluates arbitrary JS sent from the webview.
- Every write shows a preview and needs confirmation before it is applied.
- The manual checklist stays as a fallback for when the bridge breaks after a Steam update.

## Consequences
- **Security:** while Steam runs in debug mode, any local process can script the logged-in client, including the store session. Because of `--remote-allow-origins=*`, this isn't limited to local processes: a web page that learns the target ID could connect as well. The app asks the user to enable debug mode only to apply changes, shows when it's active, and explains how to turn it off (restart Steam without the flag).
- The user has to restart Steam with a flag. That's friction, and the UI has to guide through it.
- Steam client updates can break the bridge without warning, so the bridge checks that `collectionStore` and the methods it uses exist before every session, and reports "client API changed" instead of failing halfway.
- The client methods are minified MobX actions with no documented signatures. Some calls fail silently instead of throwing (see A2's details: `AddApps` ignores bare app IDs), so the bridge reads the state back after every write.
- Adds Rust code, which [0001](0001-tauri-and-client-only-nuxt.md) accounts for.

## Action items
- [x] **Spike (start of slice 2):** start Steam with `-cef-enable-debugging`, connect from a small Node script, hide and unhide one game, list collections, read hidden status, check A5.
- [x] Check A4 (private status) in the same session.
- [x] Build `SteamClientBridge`: `steam_client.rs` (Rust commands), `createTauriSteamClientBridge` (adapter), `planSync` / `createSteamSyncService` (core), the "Sync to Steam" page.
