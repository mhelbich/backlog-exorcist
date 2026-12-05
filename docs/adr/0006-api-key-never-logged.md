# 0006. The API key is read only when needed and never logged

- Status: Accepted
- Date: 2026-12-05
- Deciders: Matthias

## Context
The Steam Web API takes the key in the query string (`?key=`), so every request URL contains it. The user wants the key used read-only and never printed.

## Decision
- Core gets the key through `apiKey: () => Promise<string>`, reads it per request, and never stores it.
- `SteamApiError` messages never include the request URL or the original fetch error (not even as `cause`), because either can contain the key. `web-api.test.ts` checks this.
- **Adapters follow the same rule:** no `HttpClient` implementation logs URLs or puts them into errors.
- Dev and CLI: `STEAM_API_KEY` in a gitignored `.env`, loaded with `node --env-file-if-exists`.

## Consequences
- Debugging network errors means logging the endpoint path, not the URL.
- Where the desktop app keeps the key is decided separately in [0007](0007-desktop-api-key-stays-in-rust.md).
