# Changelog

What changed in each version, for people using the app. The app shows these notes on its About page, and each GitHub release uses its version's section. Every release needs a section here: the release workflow fails without one.

## 0.2.1 - unreleased

### Changed
- The app is called **Backlog Exorcist** in Windows search, the Start menu and Installed apps (it was "backlog-exorcist"). The update moves the install to the new name and removes the old entry; your library, marks and settings stay.

### Fixed
- The update dialog shows the release notes formatted, like the About page, instead of raw Markdown.

## 0.2.0 - 2026-12-14

### Changed
- **Rules apply on their own.** Marking a game Junk now shows its hide in the Steam outbox right away (the Junk rule is on by default); unmarking takes it back. There's no "Queue enabled" button anymore. If you marked games Junk before, their hides now show up as pending: nothing happens until you review and apply them.
- **One Steam outbox on every page.** Steam in the sidebar opens a panel with the connection to Steam and everything waiting to be applied, each change labeled with where it comes from (you, a play status or a rule). The Steam page is gone.
- **Collections is now Organize**: play status, collections and rules on one page.
- Your game details can stay private in Steam: your own API key gets them anyway.

### Added
- Rules can also remove games from a collection: "Junk → hide, remove from "Games"" mirrors "Keep → unhide, add to "Games"".
- Discarding a rule's change in the outbox keeps that game out of the rule while it still matches.
- A Steam icon on Keep and Junk when a rule reacts to the mark; hover it to see what happens.
- **Search** with Ctrl+K: games, pages and actions from anywhere.
- **Guide**: how the app works, section by section, with pictures.
- **About**: version, update check, privacy and safety, license, and these notes.
- **Activity**: what the app did and when, including every change applied to Steam and why. A game's details show its last Steam change. "Copy for a bug report" makes a block for a GitHub issue without your key, URLs or SteamID.
- **Backup**: export and import your marks, statuses, rules and pending changes in Settings; the app also keeps a daily copy of the last seven days.

### Fixed
- The Obtained column showed no icons.
- Opening a game's details no longer shifts the layout while the logo loads; the name always shows as text.
- Only the details panel slides in; the gallery next to it fades.

## 0.1.0 - 2026-12-11

### Added
- First release for Windows: triage with an explainable junk likelihood, play status as Steam collections, rules, organizing Steam through the client with a review before anything is applied, achievements by set, store data and prices, and updates from GitHub Releases.
