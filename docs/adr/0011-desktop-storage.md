# 0011. Desktop storage: JSON files behind KeyValueStorage first

- Status: Accepted for slice 1 (built 2026-12-05)
- Date: 2026-12-05
- Deciders: Matthias

## Context
Core stores its state through the `KeyValueStorage` port as versioned JSON values (`profile.v1`, `library.snapshot.v1`, `library.marks.v1`). For a library of about 400 games, the snapshot is roughly 100 KB. Slice 2 adds store data, reviews and scores per game, and those will need filtering and sorting.

## Options considered

| Option | For | Against |
|---|---|---|
| **JSON files in the app data folder (Tauri `fs` plugin or a small Rust command)** | Matches the port and the Node adapter exactly; easy to inspect and back up | Loads everything into memory; no queries |
| Tauri `store` plugin | Official, key-value, little code | A single JSON file under the hood; no real advantage over files here |
| SQLite plugin from the start | Queries, indexes, transactions; good for enrichment data | A new port shape or an awkward key-value table; migrations from day one |

## Decision
Slice 1 uses JSON files behind `KeyValueStorage`, the same storage model as the Node adapter. Revisit this when slice 2 adds per-game enrichment: if filtering and sorting in memory get slow or awkward, introduce SQLite behind a new, query-shaped port for that data. Marks and the profile can stay key-value.

## Consequences
- The Tauri adapter is a thin copy of the Node file storage: write to a temp file, then rename.
- Data written by the CLI and by the desktop app has the same format, so the files can be copied between them.

## Action items
- [x] Tauri storage adapter (`kv_get/kv_set/kv_delete` in `src-tauri/src/storage.rs`) ([roadmap, slice 1](../roadmap.md#slice-1-running-stack-library-in-local-marks-in-progress))
- [ ] Reassess at the start of slice 2 enrichment
