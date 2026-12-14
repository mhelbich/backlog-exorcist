# 0027. Backups of the user's decisions, by hand and daily

- Status: Accepted
- Date: 2026-12-14
- Deciders: Matthias

## Context
Marks, the status group setup, rules with their exceptions and changes not yet applied live only in the app's data folder ([ADR 0011](0011-desktop-storage.md)). Steam has the collections and the hidden set, but not why. Losing the folder (a new machine, a mistake, a corrupt file) loses hours of triage. Everything else (library, store data, achievements, logos) is fetched again by a sync.

## Options considered

| Option | For | Against |
|---|---|---|
| **A JSON file of the decision keys, saved through the system dialog; daily copies in the data folder** | Small (kilobytes), readable, restorable with a preview; the app's own readers handle old files | Two Rust commands and the dialog plugin |
| Copy the whole data folder | Complete | Megabytes of re-fetchable data; no preview |
| Download through the webview | No Rust | Unreliable in WebView2; no "Save as" |
| Sync to a cloud service | Off-machine | An account and a server; out of scope |

## Decision
- A backup holds the stored values of `library.marks.v1`, `profile.v1`, `status.group.v1`, `sync.automations.v1`, `sync.rules.v1`, `sync.rule-exceptions.v1`, `sync.pending.v1` and `sync.collection-edits.v1` as they are, plus the interface's theme. Never the API key. Format `backlog-exorcist-backup`, version 1; a newer version is refused with "update the app first" (`backup/backup.ts`).
- Import **replaces**: every backup key takes the file's value or is removed, the theme is restored, the app reloads. Before that, a preview reads the file with the app's own readers and shows what changes (marks new, different and removed; statuses; rules and exceptions; pending changes; profile). Steam isn't touched.
- Files go through the system's save and open dialogs, from Rust (`backup.rs`, `tauri-plugin-dialog` used from Rust only, no JS permission). Rust writes only text that parses as a backup of this app, limits files to 10 MB and cleans the suggested file name; JS never names a path.
- Once per start, the app writes `data/backups/backup-YYYY-MM-DD.json` unless the newest copy holds the same decisions, and keeps the newest seven.
- Export, import and automatic backups are recorded in the activity ([ADR 0026](0026-local-activity-log-and-scrubbed-diagnostics.md)).

## Consequences
- A new kind of decision stored under a new key needs that key in `BACKUP_KEYS`.
- Automatic copies sit next to the data, so they don't survive losing the whole folder; the Backup card says so and offers export.
- `rust-version` is 1.94 (the dialog plugin's minimum).
