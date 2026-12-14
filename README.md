# Backlog Exorcist

A desktop helper for big Steam libraries. It separates giveaway and bundle junk from games worth keeping, organizes the library in Steam itself (hidden games, collections, a play status), and helps you play what you already own.

![The library: covers, tags, review and Metacritic scores, play status, collections, achievements, how each game was obtained and today's price](docs/screenshots/library.png)

## What it does

- **Sees the whole library.** Owned games and playtime from the Steam Web API; store tags, reviews, prices and screenshots; Metacritic scores, hidden status and collections from the Steam client; achievements per game, counted by the sets you can actually earn.
- **Triage, one game at a time.** Goes through the games you haven't judged yet, most likely junk first. ← Junk, → Keep, ↓ skip, ↑ undo.
- **Explains its junk suggestions.** Every game gets a junk likelihood made of reasons you can read: claimed for free and never started, removed from the store, poor reviews, an achievement farm. It's a suggestion only; you decide.
- **Organizes Steam, not a copy of it.** Hide games, fill collections and set a play status (Playing, Play next, On hold, Completed, Dropped, as Steam collections). Rules turn marks into changes as you triage (Junk hides by default); everything waits in one outbox, reachable from every page, until you review and apply it. The app then reads Steam back to check.
- **Never removes anything from your account.** Hiding is the strongest action, and it can be undone in Steam at any time.
- **Keeps track and keeps your work.** Ctrl+K finds any game or page; the Activity page shows what was changed in Steam, when and why; your marks, statuses and rules are backed up daily and can be exported. A Guide inside the app explains everything.

| Triage | Details |
|---|---|
| ![Triage: a game with its junk likelihood and the reasons, keys for Junk, Skip, Undo and Keep](docs/screenshots/triage.png) | ![Game details with hero art, screenshots and trailers, scores, playtime and how it was obtained](docs/screenshots/details.png) |
| **Achievements** | **Review before anything is written** |
| ![Achievements left in a game, rarest first, with progress](docs/screenshots/achievements.png) | ![The Steam outbox: changes waiting for Steam, each with where it comes from](docs/screenshots/outbox.png) |

The screenshots show demo data: real games with their store data, and a made-up player.

## Install

Windows 10 and 11. Download the installer (`…_x64-setup.exe`) from the [latest release](https://github.com/mhelbich/backlog-exorcist/releases/latest) and run it. It installs for your user only, without admin rights.

The installer isn't code signed yet, so Windows SmartScreen warns about an unknown publisher on the first start. Choose **More info → Run anyway**. The app checks for new versions when it starts and installs one only when you click it.

Linux and macOS aren't released yet. Linux builds from source (see below) but is less tested.

## Getting started

1. **A Steam Web API key.** Get one at <https://steamcommunity.com/dev/apikey> (any domain name works) and save it under **Settings**. It's kept in the Windows Credential Manager, and the app's interface never sees it again.
2. **Your profile.** Paste your profile URL, custom URL name or SteamID64 under **Settings**, of the account the key belongs to. Your game details can stay private: Steam shares them with your own key.
3. **Sync.** The library loads from the Web API. Store data, achievements and the rest fill in in the background. The **Guide** in the sidebar walks through the rest.
4. **Steam in debug mode, for organizing.** Hidden status, collections, how games were obtained and every change to Steam go through the running Steam client. **Steam** in the sidebar opens the outbox, which restarts Steam in debug mode and back with one click each.

## Privacy and safety

- Everything stays on your computer: the library, your marks and settings are JSON files in `%APPDATA%\de.mhelbich.backlog-exorcist`, and the API key is in the OS keychain. The app talks to Steam's servers, the Steam client on your computer and GitHub (to check for updates), nothing else, and has no analytics.
- While Steam runs in debug mode, any program on your computer can control the Steam client through its local debugging port (127.0.0.1:8080). Switch back to normal mode when you're done; the sidebar shows while it's on.
- Changes to Steam are limited to hiding and unhiding games and editing your own collections, always after a preview. Nothing is ever removed from your account.
- Settings → Backup exports your decisions to a file; the app also keeps a daily copy of the last seven days in its data folder.

## Development

Native Windows with Node 26.14 (`.nvmrc`) and pnpm 12; the Rust toolchain for the desktop app.

```sh
pnpm install
pnpm check          # lint, typecheck, tests
pnpm desktop        # the app in development
pnpm demo           # the app in a browser with demo data, no Steam needed (http://127.0.0.1:3211)
pnpm e2e            # end-to-end tests against the demo (installed Edge or Chrome)
pnpm screenshots    # regenerate docs/screenshots/ and the guide's pictures from the demo
```

How the code is organized, every command and the rules that are easy to break are in [CLAUDE.md](CLAUDE.md). Plans are in the [roadmap](docs/roadmap.md), decisions in [docs/adr/](docs/adr/README.md), and what we found out about Steam's APIs and client in [docs/steam-integration.md](docs/steam-integration.md).

Releases: add the version's notes to [CHANGELOG.md](CHANGELOG.md), `pnpm version:set X.Y.Z`, commit, then push a tag `vX.Y.Z`. GitHub Actions builds the installer into a draft release ([ADR 0021](docs/adr/0021-windows-releases-from-tags.md)).

## License

[GPL-3.0](LICENSE). Backlog Exorcist is not affiliated with Valve or Steam. Game names, art and store data in the screenshots belong to their owners.
