# 0003. Read the library through the Steam Web API

- Status: Accepted
- Date: 2026-12-04 (built 2026-12-05)
- Deciders: Matthias

## Context
The app needs the list of owned games with playtime and last-played dates. Details on the endpoints are in [steam-integration.md](../steam-integration.md).

## Options considered

| Option | For | Against |
|---|---|---|
| **Official Web API (`GetOwnedGames`, `ResolveVanityURL`)** | Documented, stable, works without Steam running | Needs a personal API key; "Game details" must be public; no hidden status or collections |
| Steam client devtools ([0004](0004-write-via-steam-client-devtools.md)) | No key; includes hidden status and collections | Unofficial; Steam must be running in debug mode; not verified |
| Public profile page (`steamcommunity.com/id/<name>/games`) | No key | Scraping; the format changes; same privacy limits |

## Decision
Read through the official Web API with the user's key. Every response is checked and errors are sorted into types: wrong key, private profile, rate limit, HTTP error, unexpected response.

## Consequences
- Users need their own key from steamcommunity.com/dev/apikey; key handling is in [0006](0006-api-key-never-logged.md) and [0007](0007-desktop-api-key-stays-in-rust.md).
- Hidden status and collections still have to come from the client ([0004](0004-write-via-steam-client-devtools.md)). If that turns out to be reliable, it may replace the key for reading, and this ADR would be superseded.

## Note (2026-12-14)
"Game details must be public" only holds for keys from another account. The owner's own key gets the games and achievements with private game details too ([findings](../steam-integration.md#steam-web-api-official-read-only)). The Steam client could deliver the library and achievements without any key ([findings](../steam-integration.md#achievements-from-the-client-checked-2026-12-14)); not built.
