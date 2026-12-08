# 0018. Junk likelihood is an explainable sum of weighted signals, a suggestion only

- Status: Accepted
- Date: 2026-12-08
- Deciders: Matthias

## Context
Triage means a Keep or Junk mark per game ([ADR 0017](0017-verdict-marks-and-a-status-group.md)). On a library of 500 games, most aren't worth looking at for long, and the app knows a lot that hints at junk: how a game was obtained (license flags), whether the store still sells it, reviews and Metacritic, playtime and when it was last played, achievements. "Junk" here means not worth keeping in the library, which isn't the same as a bad game: Fractured Space, a delisted online game tried for 44 minutes nine years ago, is fine to let go.

When this was decided, the developer had marked no games, so there was nothing to learn weights from.

## Options considered

| Option | For | Against |
|---|---|---|
| **Weighted signals with a reason each, bands for filtering** | Every point can be explained; tuned by looking at real outliers; no training data needed | Weights are hand-picked; correlated signals add up |
| A model learned from marks (logistic regression) | Weights fitted to the user | Needs dozens of marks first; hard to explain a single score |
| Two scores (quality, interest) | More precise | Two numbers to read and sort by |
| No score, filters only | Nothing to tune | Doesn't give triage an order |

## Decision
- `junkScore()` (`domain/junk.ts`) adds weighted signals into a score from 0 to 100 and returns every signal as a reason with its points. Bands: likely junk from 45, maybe from 30, unlikely below. The weights are one table (`JUNK_WEIGHTS`).
- Signals, as tuned on the developer's library (docs/steam-integration.md, "Junk score"):
  - How it was obtained: claimed free +20, but not for apps the store no longer knows, whose free-to-play marker is gone with the store entry; free to play and never started +10.
  - The store: removed from the store everywhere +20; unlisted only with weak or no reviews +10, so delisted classics and games replaced by a new edition stay neutral. Games only blocked in the store country count as sold.
  - What others think: review percentages from 10 reviews (+25 below 50%, +15 below 70%, +5 below 80%, −15 from 90% with 50+ reviews), fewer than 100 reviews +5, Metacritic below 60 +10 and from 85 −10.
  - Achievement farms +15: 50+ unlocked in under an hour, or 500+ achievements with fewer reviews than achievements.
  - What the user did: never played +20 after 2 years in the library (+5 when recent, +10 when unknown); under an hour +25 when last played 2+ years ago (+10 otherwise); 3 to 10 hours −10, 10+ hours −30; played in the last 30 days −20.
- Content stays out: genres, tags and content descriptors are never signals. Whether something is junk depends on how it was obtained, what others think and what the user did with it, not on what kind of game it is.
- It's a suggestion. Nothing sets a mark or queues a change from the score. Marked games and apps outside triage have no score.
- The library shows it without a column: a "Junk likelihood" filter group, a toolbar button that sorts most likely junk first, and the reasons in the game details.

## Consequences
- The card triage mode can take games in score order.
- Scores move when data changes (a Sync refetches store data and licenses); the reasons say why a game crossed a band.
- Bundle purchases (several games bought in the same second) were dropped as a signal: keys activated one by one don't show, and the signal didn't separate junk on the developer's library.
- Online games whose servers are shut down are dead weight, but Steam doesn't say so; left out rather than guessed.
- Once there are 30 to 50 marks, the bands can be checked against them, and the weights changed in a new ADR if they're off.
