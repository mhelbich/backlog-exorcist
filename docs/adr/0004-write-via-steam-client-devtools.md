# 0004. Write to Steam through the Steam client's devtools

- Status: Proposed (depends on the spike under "Action items")
- Date: 2026-12-04
- Deciders: Matthias

## Context
Hiding games and managing collections are core features. The official Web API is read-only and has no endpoints for them ([steam-integration.md](../steam-integration.md)).

**Unverified assumptions.** These come from memory and community tools, not from tests:
- A1: Steam started with `-cef-enable-debugging` serves its devtools on `localhost:8080`.
- A2: The client's main JS context has `collectionStore.SetAppsAsHidden(appids, hidden)`, and collections can be created and filled through `collectionStore`.
- A3: The same context can read the library, hidden status and collections without an API key.
- A4: "Mark as private" can also be set this way.
- A5: Like current Chromium versions, Steam's devtools reject WebSocket connections whose Origin header isn't allowed. A connection from the Tauri webview (`tauri://` origin) would be refused; a connection without an Origin header (from Rust, Python or Node) works. Decky's Python backend connects this way.

## Options considered

| Option | For | Against |
|---|---|---|
| **Devtools of the running client (Decky and Millennium do this)** | Changes apply live and sync like the user's own clicks | Unofficial; can break with Steam updates; needs debug mode (security cost, see below) |
| Edit `cloud-storage-namespace-1.json` while Steam is closed (Depressurizer does this) | No debug mode | Steam must be closed; cloud sync can overwrite the changes; undocumented format |
| No automation: the app shows a checklist and the user hides games by hand | No risk at all | Doesn't scale to hundreds of games, which is the point of the app |

## Decision
If the spike confirms A1–A3 (and A5), write through the running client's devtools:
- The connection runs on the **Rust side** (a WebSocket client in a Tauri command or plugin), not in the webview, because of A5. It sits behind a `SteamClientBridge` port in core.
- Every write shows a preview and needs confirmation before it is applied.
- The manual checklist stays as a fallback for when the bridge breaks after a Steam update.

## Consequences
- **Security:** while Steam runs in debug mode, any local process can script the logged-in client, including the store session. The app asks the user to enable debug mode only to apply changes, shows when it's active, and explains how to turn it off (restart Steam without the flag).
- The user has to restart Steam with a flag. That's friction, and the UI has to guide through it.
- Steam client updates can break the bridge without warning, so the bridge needs a quick "is the API still there" check before every session.
- Adds Rust code, which [0001](0001-tauri-and-client-only-nuxt.md) accounts for.

## Action items
- [ ] **Spike (start of slice 2):** start Steam with `-cef-enable-debugging`, connect from a small Node script without an Origin header, hide and unhide one game, list collections, read hidden status. Then try the same from the webview to confirm A5. Record the results in this ADR and set it to Accepted, or write a replacement.
- [ ] Check A4 (private status) in the same session.
