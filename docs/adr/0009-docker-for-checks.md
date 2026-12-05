# 0009. Docker for lint, typecheck and tests only

- Status: Accepted
- Date: 2026-12-04 (built 2026-12-05)
- Deciders: Matthias

## Context
Checks should run the same way locally, in CI and on any machine. Developing the GUI needs a native webview, which Docker can't provide (no WebView2, no usable desktop).

## Options considered

| Option | For | Against |
|---|---|---|
| **Docker for checks only; GUI development native on Windows** | Clean Linux environment for checks; real WebView2 for the app | Two environments |
| Develop everything in WSL or a dev container | One environment | WebKitGTK instead of the WebView2 we ship; Steam runs on Windows, so the devtools connection crosses the network boundary |
| No Docker | Nothing to maintain | No reproducible Linux check before CI exists |

## Decision
- `docker/check.Dockerfile` runs lint, typecheck and tests (`pnpm check:docker`).
- No GUI development inside Docker or WSL.

## Consequences
The repo lives on the Windows filesystem, and Node runs natively. WSL and Windows never share a `node_modules` folder.
