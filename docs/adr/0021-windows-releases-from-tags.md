# 0021. Windows releases from tags in GitHub Actions; Linux stays a local Docker build

- Status: Accepted (v0.1.0, v0.2.0 and v0.2.1 released this way, 2026-12-11 to 2026-12-14)
- Date: 2026-12-11
- Deciders: Matthias
- Supersedes: [0010](0010-release-builds.md)

## Context
[ADR 0010](0010-release-builds.md) planned Windows and macOS installers from a GitHub Actions matrix. The app is verified on Windows only: restarting Steam in debug mode is untested on Linux and has only manual steps on macOS ([ADR 0013](0013-app-restarts-steam-for-debug-mode.md)). Shipping installers for platforms nobody tested would invite bug reports that can't be reproduced.

## Options considered

| Option | For | Against |
|---|---|---|
| **Windows from CI, published on a tag** | The one verified platform; reproducible builds; downloads on GitHub Releases | No Linux or macOS downloads |
| Windows, Linux and macOS in a matrix | More users | Two of three platforms untested |
| Local builds uploaded by hand | No CI | Not reproducible; easy to ship from a dirty tree |

## Decision
- Pushing a tag `vX.Y.Z` runs `.github/workflows/release.yml` on `windows-latest`: checks first, then `tauri-action` builds the NSIS installer and the updater files ([ADR 0022](0022-updater-and-unsigned-windows-builds.md)) into a **draft** GitHub Release. The developer publishes the draft after installing it once.
- The tag must equal the app version: `apps/desktop/package.json` is the one source, `tauri.conf.json` reads it and `Cargo.toml` is kept in step by `pnpm version:set`. The workflow fails on a mismatch.
- Only the NSIS installer is published (per-user install, no admin rights, what the updater uses). No MSI.
- `.github/workflows/ci.yml` runs `pnpm check` and `cargo test` on every push and pull request.
- Linux keeps its local Docker build (`pnpm desktop:build:linux`). Linux and macOS join the release matrix once they are verified.

## Consequences
- Releases need a GitHub-hosted Windows runner; for a public repository they are free.
- [ADR 0009](0009-docker-for-checks.md) stays: Docker for local Linux checks, CI runs the same commands natively.

## Action items
- [x] `ci.yml` and `release.yml`, Dependabot for npm, Cargo and Actions ([roadmap](../roadmap.md#release-done))
- [x] First release v0.1.0, installed from the draft before publishing

Since then the release text comes from `CHANGELOG.md` and CI runs end-to-end tests too ([ADR 0028](0028-end-to-end-tests-against-the-demo.md)).
