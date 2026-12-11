# 0019. GPL-3.0 license

- Status: Accepted
- Date: 2026-12-11
- Deciders: Matthias

## Context
The repository goes public with its first release. Without a license file, nobody may use, change or share the code, even when they can read it.

## Options considered

| Option | For | Against |
|---|---|---|
| **GPL-3.0** | Forks and redistributed builds stay open source | Code can't be pulled into closed-source projects |
| MIT | Short, permissive, the most common choice | Allows closed forks of the app |
| Apache-2.0 | Permissive with a patent grant | Allows closed forks; longer |
| MPL-2.0 | Copyleft per file | Weaker than wanted for a whole app |

## Decision
- The project is licensed under the GNU General Public License v3.0 (`LICENSE`, SPDX `GPL-3.0-only`).
- Every package's `package.json` and the crate's `Cargo.toml` declare the license. Source files carry no per-file headers.
- Dependencies must be GPL-compatible (MIT, Apache-2.0, BSD, ISC, MPL-2.0 and the like are fine).

## Consequences
Contributions are accepted under the same license. A later relicense would need every contributor's consent.
