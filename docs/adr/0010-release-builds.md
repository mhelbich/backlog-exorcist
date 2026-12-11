# 0010. Release builds: Linux in Docker, Windows and macOS in CI

- Status: Superseded by [0021](0021-windows-releases-from-tags.md) (the Docker build for Linux stays)
- Date: 2026-12-04
- Deciders: Matthias

## Context
Tauri can't cross-compile installers reliably: Windows installers need Windows, and macOS needs macOS. The developer machine is Windows.

## Options considered

| Option | For | Against |
|---|---|---|
| **GitHub Actions matrix with `tauri-action`; Linux build also in Docker** | Every platform builds on its own OS; the Linux build is reproducible locally | Needs a GitHub repository and CI setup |
| Local builds only | No CI | No macOS installer; Linux only through Docker or WSL |

## Decision
- A Docker image builds the Linux AppImage and deb packages (WebKitGTK).
- A GitHub Actions matrix with `tauri-action` builds the Windows and macOS installers.

## Consequences
- **Code signing:** unsigned Windows installers trigger SmartScreen warnings, and unsigned macOS apps are blocked by Gatekeeper. Notarization needs a paid Apple Developer account. For personal use, unsigned builds are fine. Sharing with others needs a decision on certificates (a new ADR).
- Tauri's updater needs its own signing key. Decide on that together with signing.

## Action items
- [x] Docker image for the Linux build: `docker/linux-build.Dockerfile`, `pnpm desktop:build:linux` ([roadmap, slice 1](../roadmap.md#slice-1-running-stack-library-in-local-marks-done))
- [ ] CI matrix once a GitHub repository exists ([roadmap, later](../roadmap.md#later))
