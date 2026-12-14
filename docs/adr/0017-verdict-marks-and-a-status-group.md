# 0017. Marks are the verdict; play status is an opt-in group of Steam collections

- Status: Accepted; the page split (automations on Collections, review on the Steam page) superseded by [ADR 0024](0024-one-outbox-for-steam-changes.md)
- Date: 2026-12-08
- Deciders: Matthias
- Supersedes point 5 of [ADR 0012](0012-steam-is-the-source-of-truth-for-organization.md) ("marks stay the triage axis, unchanged") in part: marks stay the triage axis, but only Keep and Junk.

## Context
Marks were Keep, Junk, Play next and Completed, one per game. They answer two different questions:
- **Verdict:** is this game worth my time at all? Keep or Junk. Junk scoring and the card triage mode build on it.
- **Status:** where is the game in my playing? Play next, Completed. That's independent of the verdict: a game can be kept and completed, or kept and on hold.

Because a game has one mark, the two block each other. The status part also behaves like collections already: the presets turned Play next and Completed into the collections "Play next" and "Completed", so the app kept the same information twice. Collections are visible in the Steam client, on the Deck and on other machines; local marks aren't.

A useful status set is larger than two: Playing, Play next, On hold, Completed, Dropped. Statuses are exclusive (a game is playing or dropped, not both); Steam collections aren't.

On the developer's library no game had a Play next or Completed mark when this was decided.

## Options considered

| Option | For | Against |
|---|---|---|
| Keep four exclusive marks | Built | Verdict and status block each other; status kept twice (mark and collection) |
| Two local axes (verdict and status) | Works without Steam | Status still duplicated in collections; invisible outside the app |
| Statuses as plain collections | Nothing new | Nothing keeps a game out of Playing and Completed at once |
| **Verdict marks plus an opt-in status group of Steam collections** | Status lives in Steam; exclusive where it matters; users who don't want it aren't bothered | One new concept; changes reach Steam only when applied |

## Decision
- Marks are Keep and Junk; no mark means undecided. Stored Play next and Completed marks are dropped when read. Automations and the former rules per mark that only matched those marks are dropped too; the "Play next" and "Completed" presets go.
- A **status group** is an ordered list of statuses, each backed by a static Steam user collection. It's stored locally (`status.group.v1`): per status its name and, once the collection exists, its Steam collection ID, so a rename in Steam doesn't break it ([ADR 0014](0014-collection-edits-refer-to-steam-ids.md)). Until then the name is used, and setting it up queues the collection's creation.
- It's **opt-in**: the Collections page recommends Playing, Play next, On hold, Completed and Dropped with an explanation; names can be changed before it's created. Existing collections with those names are used instead of new ones. Removing the group leaves the collections in Steam.
- Setting a status queues adding the game to that collection and taking it out of the group's other collections; clearing it takes it out of all of them. A game that Steam has in two status collections is shown as a conflict; setting one status resolves it.
- Automations move from the Steam page to the Collections page: they organize the library, and "hidden" is a collection in Steam too. The Steam page keeps the connection and the review and apply of the queue.

## Consequences
- The library gets status views and a status column; the collection chips leave out status collections. The selection bar, the row menu and the game details set a status.
- Status changes are queued like other collection changes: they show as pending right away and reach Steam when applied in debug mode.
- Steam collections have no order, so a ranked "play next" queue would need local ordering on top; left out until it's missed.
- Follow-ups: suggesting Playing from recent playtime and Completed from 100% achievements, as automation conditions that queue nothing without review.
