# 0023. Rules apply continuously; their changes are derived, not queued

- Status: Accepted; "rules never take games out of collections" superseded by [ADR 0025](0025-rules-can-remove-from-a-collection.md)
- Date: 2026-12-14
- Deciders: Matthias
- Supersedes point 4 of [ADR 0012](0012-steam-is-the-source-of-truth-for-organization.md) ("running them adds pending changes")

## Context
Two paths lead from a decision in the app to a pending change for Steam, and they behave differently:

- **Direct actions queue at once.** Setting a play status, the Steam menu and the selection bar add to `sync.pending.v1`; the Steam badge counts up right away.
- **Marks queue nothing.** Keep and Junk stay local. They reach Steam only through automations ("Junk → hide in Steam", on by default), and only when someone opens the Collections page and clicks "Queue enabled".

Testing v0.1.0 showed the gap: after triaging, Junk games stay visible in Steam, and nothing says why or where the button is. The queue also can't tell where a change came from. A hide queued by an automation run stays when the game is unmarked, so the queue drifts away from the marks it was made from.

## Options considered

| Option | For | Against |
|---|---|---|
| Keep "Queue enabled" | Built; the user controls when rules run | The gap above; stale hides outlive their marks |
| Run enabled automations after every mark change, store the result in the queue | Small change; marks show up as pending at once | Unmarking still leaves the hide queued; "last edit wins" mixes rule output with explicit edits |
| **Rules as standing conditions: their changes are computed from the current library on every read, next to the stored queue** | Always in step with marks and the last Steam read; unmarking takes the change back; no button | The pending list becomes two sources; discarding a rule's change needs an exception that is stored |

## Decision
- **Pending changes have two sources.** The stored queue (`sync.pending.v1`) keeps only what the user did directly: status, the Steam menu, the selection bar, collection edits. **Rule changes** are computed whenever the pending list is read: every enabled, complete rule against the current entries, minus what the last Steam read already shows (`shownInSnapshot`). They are never stored.
- **An explicit edit wins.** When a stored change and a rule change have the same key (`changeKey`: an app's visibility, or its membership in one collection), the stored one counts and the rule's is left out. Between rules, the later one in the list wins, as before.
- **Exceptions.** Discarding a rule change in the review stores an exception for that game and that change (`sync.rule-exceptions.v1`: the change key and the rule's ID). It lasts while the game matches the rule; once the game stops matching (unmarked, marked Keep), the exception is dropped, so marking it Junk again hides it again. The rule shows how many exceptions it has and can clear them.
- **Rules stay additive and reviewed.** They hide, unhide and add to collections; they never take games out of collections. Nothing is written to Steam without review and Apply ([ADR 0004](0004-write-via-steam-client-devtools.md), [ADR 0005](0005-never-delete-from-account.md)). Apply is still planned against fresh client state (`planChanges`); after it, the read-back makes applied rule changes disappear from the computed list.
- **Conditions on app kinds** need a client snapshot; without one, those rules produce nothing.
- `runAutomations()` and the "Queue enabled" and per-rule "Queue" buttons go. `enabled` means the rule applies. In the interface, automations are called **rules**; the code keeps `Automation` (`sync/automations.ts`, `sync.automations.v1`).
- **Triage and the details show the consequence**: when an enabled rule reacts to a mark, its button carries a Steam icon, and its tooltip says what happens ("Hides in Steam").
- No migration of the queue: changes queued by earlier "Queue enabled" runs stay in the stored queue as explicit edits, because their origin isn't recorded.

## Consequences
- After updating, a library with Junk marks shows their hides as pending at once (the junk rule is on by default). That is the point, and it still needs Apply; the release notes say so.
- The pending count, the review and the library's pending badges read one combined list (`steamSync.pending()`), which joins the stored queue, rule changes and exceptions. It reads the library on every call; cheap at the sizes measured in [ADR 0011](0011-desktop-storage.md).
- Each pending change carries its origin (`you`, a status, or a rule's ID), so the review can group and label it ([ADR 0024](0024-one-outbox-for-steam-changes.md)).
- Turning a rule off removes its changes from the list at once. Turning it on shows them at once.
- Rules on new conditions (100% achievements, recent playtime, from the [roadmap](../roadmap.md)) fit without a run step.

## Action items
- [x] Core: `pendingChanges()` that joins the stored queue, rule changes and exceptions, with an origin per change; drop `runAutomations()`; exceptions stored and pruned when a game stops matching
- [x] Review: discarding a rule change stores an exception; rules show and clear their exceptions
- [x] Triage and details: the rule consequence on Keep and Junk
- [x] Demo data and screenshots updated
- [ ] Release notes for the behavior change
