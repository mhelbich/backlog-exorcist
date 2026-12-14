# 0025. Rules can remove games from a named collection

- Status: Accepted
- Date: 2026-12-14
- Deciders: Matthias
- Supersedes the clause "Removals … never from an automation" in [ADR 0012](0012-steam-is-the-source-of-truth-for-organization.md) and "they never take games out of collections" in [ADR 0023](0023-rules-apply-continuously.md)

## Context
Rules have a visibility action (hide, unhide) and a collection action (add to one collection). Visibility is symmetric: "Keep → unhide" undoes what "Junk → hide" did once a game changes from Junk to Keep. Collections aren't: "Keep → add to "Games"" puts a game there, and when it's marked Junk later, nothing takes it out again. The collection drifts away from the marks it was meant to mirror.

Removals were kept out of automations in [ADR 0012](0012-steam-is-the-source-of-truth-for-organization.md) because running an automation wrote its changes into the queue once: a removal there would have stayed after the game stopped matching, without a trace of where it came from. Since [ADR 0023](0023-rules-apply-continuously.md), rule changes are computed on every read, labeled with their rule in the outbox, taken back when a game stops matching, and excepted when discarded. Nothing is written without review and Apply.

## Options considered

| Option | For | Against |
|---|---|---|
| Rules stay additive; cleanup by hand | Nothing to build | Rule-filled collections drift away from the marks |
| **A second, optional collection field: "Remove from"** | Symmetric with hide/unhide; "Junk → hide, remove from "Games"" in one rule; explicit about what's removed | Users write the counter-rule themselves |
| The app records what rules applied and reverses it when a game stops matching | No counter-rules needed | A ledger of applied changes; reverses only what was applied after it existed; more to explain |
| A rule "owns" its collection and keeps it equal to its matches | Exact mirror | Removes games the user added by hand |

## Decision
- A rule has two optional collection fields, **Add to** and **Remove from**, each naming one static user collection. A rule may use both (Junk → remove from "Games", add to "Junk pile"), not with the same collection.
- A rule is complete with a condition and at least one action: hide or unhide, add to, or remove from.
- **Remove from** never names a status collection: the status group moves games between those itself ([ADR 0017](0017-verdict-marks-and-a-status-group.md)). Saving such a rule is refused. Favorites and dynamic collections can't be named either, as before.
- Removals are pending changes like any other: labeled with their rule, reviewed and applied in the outbox, taken back when the game stops matching, excepted when discarded. Where rules disagree about one game and collection (add against remove), the later rule wins, as with hide and unhide. A change the user queued directly wins over both.
- Stored rules without the field read as "Remove from: none" (`removeFrom: null` in `sync.automations.v1`), so the format version stays.

## Consequences
- "Keep → unhide, add to "Games"" plus "Junk → hide, remove from "Games"" keep both the hidden list and the collection in step with the marks.
- Rules that pull games out of collections only take out what matches their condition; games that don't match are never touched.
- The outbox shows "Remove from …" sections from rules, not only from the user's own edits.

## Action items
- [x] Core: `removeFrom` on automations, validation (not the add-to collection, not a status collection), changes and parsing
- [x] Rules card: a "Remove from" field; rule summaries and the mark buttons ("removes from "Games" in Steam") include it
