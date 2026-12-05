# 0011. Desktop storage: JSON files behind KeyValueStorage first

- Status: Accepted (built 2026-12-05, reassessed 2026-12-06 for slices 2 and 3)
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

## Reassessment (2026-12-06)
Slice 2 added the client snapshot (`steam.client.v1`), image URLs, two queues, automations and collection edits, all as JSON values. Measured on the developer's library (685 entries, files of 72 to 158 KB) and on a synthetic library 12 times larger (8,220 entries, about 4 MB):

| | Real library | 12x library |
|---|---|---|
| `getLibrary()` in core (Node, median) | 1.7 ms | 16 ms |
| Writing marks | 2 ms | 3 ms |
| Reading all library keys through Tauri IPC | 13 ms, then 5.5 ms with raw bytes | about 4 MB through IPC |

Slice 3 enrichment, estimated at tags, categories, review summary and a short description per game, comes to 0.6 MB for 600 games and 5.8 MB for 6,000; parsing it takes 1 and 10 ms.

The cost was in the IPC, not in JSON: `kv_get` returned a JSON-encoded string, and a 6 MB value took 278 ms to read. It now returns the value's bytes as a raw IPC response (an `ArrayBuffer`), which cut that to 62 ms and the real library's keys from 13 to 5.5 ms. Writes still send a string (146 ms for 6 MB); they only happen on Refresh and Read from Steam.

**Result: JSON files behind `KeyValueStorage` stay, through slice 3.** Enrichment gets its own keys, separate from the snapshot, so a Refresh doesn't rewrite it, with a fetch time per app for incremental updates. Introduce SQLite behind a query-shaped port when one of these happens:
- a library page load on a real library takes more than about 200 ms,
- a feature needs history or queries over time (playtime history, prices),
- a single value grows past about 10 MB.

Not storage, but found on the way: the library table renders every row (503 here). At several thousand rows it will need virtualization before storage becomes the bottleneck.

## Action items
- [x] Tauri storage adapter (`kv_get/kv_set/kv_delete` in `src-tauri/src/storage.rs`) ([roadmap, slice 1](../roadmap.md#slice-1-running-stack-library-in-local-marks-done))
- [x] Reassess at the start of slice 2 enrichment (see above); `kv_get` returns raw bytes
