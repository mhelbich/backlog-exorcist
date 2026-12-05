# 0013. The app may restart the Steam client to switch debug mode

- Status: Accepted (built and verified on Windows 2026-12-05)
- Date: 2026-12-05
- Deciders: Matthias

## Context
Reading from and writing to Steam needs the client in debug mode (`-cef-enable-debugging`, [ADR 0004](0004-write-via-steam-client-devtools.md)). Until now the user had to exit Steam, start it from a shell with the flag, and later restart it normally, because debug mode lets any local process script the logged-in client. That's tedious enough that people would leave debug mode on.

## Options considered

| Option | For | Against |
|---|---|---|
| Manual instructions only | No process control in the app | Tedious; encourages leaving debug mode on |
| **A Rust command that closes Steam (`-shutdown`) and starts it with or without the flag** | One click each way; turning debug mode off is as easy as on | The app closes another program; Steam's location and process detection differ per OS |
| `.cef-enable-remote-debugging` file in the Steam folder | No flag needed | Debug mode stays on permanently, the opposite of what we want |
| Kill the Steam process | Fast | Can lose state; Steam's own `-shutdown` is the clean exit |

## Decision
A Rust command `steam_client_restart(debug: bool)`:
- JS passes only the bool. The executable comes from Steam's install record (`HKCU\Software\Valve\Steam\SteamExe` on Windows, must be an existing `steam.exe`) or `steam` on PATH (Linux). The only arguments are `-shutdown` and `-cef-enable-debugging`. macOS isn't supported yet and gets an error.
- If Steam runs, it sends `-shutdown`, waits up to a minute for the process to go (`tasklist` on Windows, `/proc/*/comm` on Linux) and fails with a message if it doesn't. Then it starts Steam detached.
- In debug mode it waits up to two minutes for the devtools target; core then polls the status until the client's stores are loaded.
- The UI always asks first: Steam closes, and a running game may close with it.

## Consequences
- The Rust side gains a sixth job: process control for Steam, limited to this one command.
- A Steam started by the app is its child process. On Windows it keeps running when the app exits; on Linux a thread reaps it.
- Processes started from a packaged (MSIX) host inherit its file and registry virtualization. Test the restart from the app started normally, not from a packaged shell.
- The manual instructions stay on the Steam page as a fallback.
- Verified on Windows 2026-12-05: normal restart about 12 s, debug restart about 6 s until the client was ready. Linux is built but not verified yet; macOS gets an error until someone finds its Steam binary and checks `-shutdown` and the flag there.

