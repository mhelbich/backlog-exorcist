# 0005. The app never removes games from the Steam account

- Status: Accepted
- Date: 2026-12-04
- Deciders: Matthias

## Context
The user wants permanent removal only behind a double or triple opt-in. Steam has no API for it; removal goes through help.steampowered.com and can't be undone.

## Options considered

| Option | For | Against |
|---|---|---|
| **Never remove; hide instead, plus an optional list of support links** | Nothing irreversible happens through the app | The user does the final removal step by hand |
| Automate the support-site flow behind several confirmations | Fully automated | Irreversible, unofficial, fragile; a bug could remove games the user paid for |

## Decision
- Hiding is the normal, reversible action for junk.
- The app never removes anything from the account itself. At most it keeps a separate "remove permanently" list with links to the Steam support page for each game, behind an explicit opt-in in several steps.

## Consequences
No code automates anything on the Steam support site.
