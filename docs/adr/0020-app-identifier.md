# 0020. App identifier `de.mhelbich.backlog-exorcist`

- Status: Accepted
- Date: 2026-12-11
- Deciders: Matthias

## Context
Tauri's `identifier` names the app data folder (`%APPDATA%\<identifier>` on Windows, `~/.local/share/<identifier>` on Linux), the macOS bundle ID and the Windows installer identity. The keychain entry for the API key uses the same string as its service name. Changing it after a release moves all of these: users would lose their marks, settings and saved key.

During development, `dev.helbich.backlog-exorcist` was used as a placeholder. Nothing checks that the publisher owns the domain in a reverse-DNS ID, except stores: Flathub, for example, verifies the domain or the GitHub account.

## Options considered

| Option | For | Against |
|---|---|---|
| **`de.mhelbich.backlog-exorcist`** | The developer owns `mhelbich.de`; holds up in stores that verify | Development data moves once |
| `dev.helbich.backlog-exorcist` | Already in use | The domain isn't owned |
| `io.github.mhelbich.backlog-exorcist` | Tied to the GitHub account | Ties the identity to the host of the repository |

## Decision
- The identifier is `de.mhelbich.backlog-exorcist`, from the first public release on. It doesn't change again.
- The keychain service name in `keychain.rs` is the same string.
- No migration code: no release used the old identifier. A development copy can be moved by hand (rename the app data folder, save the API key again).

## Consequences
Store submissions later (Flathub, winget) can prove ownership through `mhelbich.de`.
