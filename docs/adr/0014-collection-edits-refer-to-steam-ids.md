# 0014. Collection edits refer to Steam's collection IDs; game changes keep names

- Status: Accepted (built and verified against the Windows client 2026-12-06)
- Date: 2026-12-06
- Deciders: Matthias

## Context
[ADR 0012](0012-steam-is-the-source-of-truth-for-organization.md) queues every edit to Steam's organization as a pending change, including creating, renaming and deleting collections. Game changes (`sync.pending.v1`) name their collection, which is simple and lets a change create the collection on apply. Steam's collection names aren't unique, though, and a rename changes the name every queued change uses.

## Options considered

| Option | For | Against |
|---|---|---|
| Everything by name | One shape; matches the existing queue | A rename or delete can hit the wrong collection when names repeat; a queued rename strands the game changes queued under the old name |
| Everything by ID | Unambiguous | A game change can't target a collection that doesn't exist yet; the whole queue format changes |
| **Collection edits by ID in their own queue; game changes by name, moved along with renames** | Renames and deletes hit exactly one collection; the game queue stays as it is | Two queues; rules for how game changes follow edits |

## Decision
- Collection edits are a separate queue, `sync.collection-edits.v1`: `create` (a name), `rename` (ID, Steam's name, new name) and `delete` (ID, name). One edit per ID, the last wins. Only static user collections (`uc-...`) can be renamed or deleted; dynamic and system collections are read only.
- Game changes follow the edits when they are queued: queuing a rename moves the game changes for the old name to the new one (discarding it moves them back), and game changes queued later under the old name follow too. A second rename keeps Steam's name as `from`; renaming back to it drops the rename. Queuing a delete drops the game changes for that collection.
- The plan judges game changes against the collections as the edits will leave them. Apply order: creates and renames, then hide and unhide, then game changes, deletes last. Both queues are verified by reading back.
- Collection IDs are `uc-` plus Base64-like characters (seen: letters, digits, `*`, `+`). Validation accepts visible ASCII without quotes and backslashes.

## Consequences
- Menus that offer collections show them as the queue will leave them (`queuedCollectionNames`).
- Deleting a collection is the one removal an edit can make. It needs an explicit confirmation, and the games stay in the library ([0005](0005-never-delete-from-account.md)). Automations never queue collection edits.
- Verified on 2026-12-06 with a throwaway collection: create, rename (same ID afterwards) and delete, each applied and read back.
