# 0028. End-to-end tests against the generated demo, in CI

- Status: Accepted
- Date: 2026-12-14
- Deciders: Matthias

## Context
Core has unit tests; the interface had none. Two kinds of breakage slipped through: an icon scan that left a column empty, and a production-only deadlock (a top-level `await` in `services.ts` while the demo's chunk imported shared code from the entry chunk) that left the page blank without an error. Both only show in a running app. The demo (`apps/desktop/demo/`) runs the real services on fakes with fixed data, without Steam, a key or Rust.

## Options considered

| Option | For | Against |
|---|---|---|
| **Playwright Test against the generated demo, Chrome on Linux, every push and PR** | Waiting assertions, traces on failure; the production build is what's tested; no browser download | A few minutes per run |
| Against the Nuxt dev server | No build step | Dependency optimization reloads the page on first load: flaky |
| Screenshots compared pixel by pixel | Catches visual changes | Fonts and image loading differ between machines: flaky |
| Inside the Tauri app (WebDriver) | The real shell | Windows runners, Steam not there anyway; slow and brittle |

## Decision
- `apps/desktop/e2e/`: Playwright Test with the installed browser (`channel` chrome in CI, msedge on Windows), against `nuxt generate` of the demo (`.output-demo`, `pnpm e2e`), served by a small static server.
- The flows that matter: the library, marking with rules and the outbox through apply, taking changes back and exceptions, removing from a collection, triage keys, the search, and every page opening. Every test fails on errors the page logs or throws (missed Steam images excepted).
- CI job `e2e` on every push to main and every pull request; a newer push cancels the run it replaces (one concurrency group per PR or branch); commits touching only docs skip CI. Reports and traces of failed tests are kept for 14 days.
- No pixel comparisons. `pnpm screenshots` stays for the README and the guide.
- `services.ts` is set up by a Nuxt plugin before mounting (`initServices()`), not by a top-level `await`.

## Consequences
- Interface changes that move texts or roles need the tests adjusted; they select by role and visible text, as users do.
- New features that need data need it in the demo too (already a rule for the screenshots).
