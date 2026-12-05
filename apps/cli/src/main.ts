import { resolve } from 'node:path'
import { createFetchHttpClient, createFileStorage, envApiKey } from '@backlog-exorcist/adapters/node'
import {
  createLibraryService,
  createSteamWebApi,
  isMark,
  type LibraryEntry,
} from '@backlog-exorcist/core'

const USAGE = `Usage: pnpm bx <command>

  connect <profile>        Steam profile URL, custom URL name or SteamID64
  refresh                  Fetch owned games from Steam
  summary                  Counts by playtime and mark
  list [never|under-1h|played|keep|junk|play-next] [--limit N]
  mark <keep|junk|play-next|clear> <appId...>

Data is stored in ./data (gitignored). The API key comes from STEAM_API_KEY in .env.`

const root = resolve(import.meta.dirname, '../../..')
const service = createLibraryService({
  api: createSteamWebApi({ http: createFetchHttpClient(), apiKey: envApiKey() }),
  storage: createFileStorage(resolve(root, 'data')),
})

const LIST_FILTERS: readonly string[] = ['never', 'under-1h', 'played', 'keep', 'junk', 'play-next']

const hours =(minutes: number) => (minutes / 60).toFixed(1).padStart(7)

async function main(args: string[]): Promise<void> {
  const [command, ...rest] = args
  switch (command) {
    case 'connect': {
      const input = rest.join(' ')
      const steamId = await service.connectProfile(input)
      console.log(`Connected ${steamId}`)
      return
    }
    case 'refresh': {
      const snapshot = await service.refresh()
      console.log(`Fetched ${snapshot.games.length} games for ${snapshot.steamId}`)
      return
    }
    case 'summary': {
      const view = await requireLibrary()
      const { summary: s } = view
      console.log(`Library of ${view.steamId}, fetched ${view.fetchedAt.toISOString()}`)
      console.log(`  ${s.total} games, ${hours(s.totalPlaytimeMinutes).trim()} h total`)
      console.log(`  never played ${s.byBucket.never}, under 1h ${s.byBucket['under-1h']}, played ${s.byBucket.played}`)
      console.log(`  marks: keep ${s.byMark.keep}, junk ${s.byMark.junk}, play next ${s.byMark['play-next']}, unmarked ${s.byMark.unmarked}`)
      return
    }
    case 'list': {
      const view = await requireLibrary()
      const limitAt = rest.indexOf('--limit')
      const limit = limitAt >= 0 ? Number(rest[limitAt + 1]) : 25
      const positional = rest.filter((arg, i) => !arg.startsWith('--') && (limitAt < 0 || i !== limitAt + 1))
      const filter = positional[0]
      if (filter !== undefined && !LIST_FILTERS.includes(filter)) {
        throw new Error(`Unknown filter "${filter}". Use one of: ${LIST_FILTERS.join(', ')}.`)
      }
      if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit needs a positive number.')
      const matches = (e: LibraryEntry) => filter === undefined || e.bucket === filter || e.mark === filter
      const rows = view.entries.filter(matches).toSorted((a, b) => b.game.playtimeMinutes - a.game.playtimeMinutes)
      for (const e of rows.slice(0, limit)) {
        console.log(`${String(e.game.appId).padStart(8)} ${hours(e.game.playtimeMinutes)} h  ${(e.mark ?? '').padEnd(9)} ${e.game.name}`)
      }
      console.log(`(${Math.min(limit, rows.length)} of ${rows.length})`)
      return
    }
    case 'mark': {
      const [mark, ...ids] = rest
      if (mark !== 'clear' && !isMark(mark)) throw new Error('Mark must be keep, junk, play-next or clear.')
      const appIds = ids.map(Number)
      if (appIds.length === 0 || appIds.some((id) => !Number.isInteger(id))) throw new Error('Give one or more numeric appIds.')
      await service.setMark(appIds, mark === 'clear' ? null : mark)
      console.log(`Marked ${appIds.length} game(s) as ${mark}`)
      return
    }
    default:
      console.log(USAGE)
  }
}

async function requireLibrary() {
  const view = await service.getLibrary()
  if (view === null) throw new Error('No library yet. Run `pnpm bx connect <profile>` and `pnpm bx refresh` first.')
  return view
}

main(process.argv.slice(2)).catch((error: unknown) => {
  // Errors from core never contain the API key (see SteamApiError).
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : error)
  process.exitCode = 1
})
