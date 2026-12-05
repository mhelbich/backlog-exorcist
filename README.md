# backlog-exorcist

A desktop helper for Steam libraries: separate giveaway and bundle junk from genuinely good games, organize the library, and play what you already own.

Plans: [docs/roadmap.md](docs/roadmap.md) · Decisions: [docs/adr/](docs/adr/README.md) · Steam findings: [docs/steam-integration.md](docs/steam-integration.md)

## Layout

| Path | What |
|---|---|
| `packages/core` | Pure TypeScript domain logic. No Node, Tauri or Vue imports (enforced by ESLint). Talks to the world through ports in `src/ports.ts`. |
| `packages/adapters` | Port implementations. `./node`: fetch, file storage, env key. Tauri adapters come with the desktop app. |
| `apps/cli` | Dev CLI to try core against the real Steam API. |
| `apps/desktop` | Tauri 2 + Nuxt app (not yet). |
| `docker/` | Container for lint, typecheck and tests. |

## Setup

Requires Node 26.14 (`.nvmrc`) and pnpm 12.

```sh
pnpm install
pnpm check          # lint + typecheck + tests
pnpm check:docker   # same, in a clean Linux container
```

## Trying it against Steam

Copy `.env.example` to `.env` and set `STEAM_API_KEY` (from https://steamcommunity.com/dev/apikey). `.env` is gitignored; never commit or print the key.

```sh
pnpm bx connect https://steamcommunity.com/id/<name>
pnpm bx refresh
pnpm bx summary
pnpm bx list never --limit 50
pnpm bx mark junk 12345 67890
```

Data is stored as JSON in `./data` (gitignored). Marks are local only; nothing is written to Steam.
