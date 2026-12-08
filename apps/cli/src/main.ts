import { resolve } from 'node:path'
import { createFetchHttpClient, createFileStorage, envApiKey } from '@backlog-exorcist/adapters/node'
import {
  createLibraryService,
  createSteamWebApi,
  isMark,
  MARKS,
  type LibraryEntry,
} from '@backlog-exorcist/core'

const USAGE = `Usage: pnpm bx <command>

  connect <profile>        Steam profile URL, custom URL name or SteamID64
  refresh                  Fetch owned games from Steam
  enrich [--max-age DAYS]  Fetch store data (tags, reviews) for games without it or older than DAYS (default 7)
  achievements             Fetch achievement progress (totals daily, lists for games played since the last fetch)
  summary                  Counts by playtime and mark
  list [never|under-1h|played|${MARKS.join('|')}] [--limit N]
  mark <${MARKS.join('|')}|clear> <appId...>

Data is stored in ./data (gitignored). The API key comes from STEAM_API_KEY in .env.`

const root = resolve(import.meta.dirname, '../../..')
const service = createLibraryService({
  api: createSteamWebApi({ http: createFetchHttpClient(), apiKey: envApiKey() }),
  storage: createFileStorage(resolve(root, 'data')),
})

const LIST_FILTERS: readonly string[] = ['never', 'under-1h', 'played', ...MARKS]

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
      const { snapshot, imagesResolved } = await service.refresh()
      console.log(`Fetched ${snapshot.games.length} games for ${snapshot.steamId}`)
      console.log(
        imagesResolved === null
          ? 'Image lookup failed; keeping previous image URLs.'
          : `Resolved store images for ${imagesResolved} apps.`,
      )
      return
    }
    case 'enrich': {
      const maxAgeAt = rest.indexOf('--max-age')
      const maxAgeDays = maxAgeAt >= 0 ? Number(rest[maxAgeAt + 1]) : undefined
      if (maxAgeDays !== undefined && !(maxAgeDays >= 0)) throw new Error('--max-age needs a number of days.')
      const started = Date.now()
      const result = await service.enrich({
        ...(maxAgeDays === undefined ? {} : { maxAgeDays }),
        onProgress: (done, total) => process.stdout.write(`\r  ${done} of ${total}`),
      })
      process.stdout.write('\n')
      console.log(
        `Fetched store data for ${result.fetched} of ${result.due} due apps (${result.unknown} unknown to the store) in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
      )
      if (result.error !== null) console.log(`Stopped early: ${result.error}`)
      return
    }
    case 'achievements': {
      const started = Date.now()
      const result = await service.syncAchievements({ onProgress: (done, total) => process.stdout.write(`\r  ${done} of ${total}`) })
      process.stdout.write('\n')
      console.log(
        `Checked totals for ${result.checked} games, fetched ${result.fetched} of ${result.due} due lists in ${((Date.now() - started) / 1000).toFixed(1)} s.`,
      )
      if (result.error !== null) console.log(`Stopped early: ${result.error}`)
      const entries = (await requireLibrary()).entries.filter((e) => e.triage && e.achievements !== null)
      const count = (test: (e: LibraryEntry) => boolean) => entries.filter(test).length
      console.log(`With achievements: ${entries.length}, 100%: ${count((e) => e.achievements?.perfect === true)}, started: ${count((e) => (e.achievements?.unlocked ?? 0) > 0 && e.achievements?.perfect === false)}`)
      return
    }
    case 'summary': {
      const view = await requireLibrary()
      const { summary: s } = view
      console.log(`Library of ${view.steamId}, fetched ${view.fetchedAt.toISOString()}`)
      console.log(`  ${s.total} games, ${hours(s.totalPlaytimeMinutes).trim()} h total`)
      console.log(`  never played ${s.byBucket.never}, under 1h ${s.byBucket['under-1h']}, played ${s.byBucket.played}`)
      console.log(`  marks: ${MARKS.map((m) => `${m} ${s.byMark[m]}`).join(', ')}, unmarked ${s.byMark.unmarked}`)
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
        const review = e.store?.review ? `${e.store.review.percent}%`.padStart(4) : '    '
        const tags = e.store?.tags.slice(0, 3).join(', ') ?? ''
        console.log(`${String(e.game.appId).padStart(8)} ${hours(e.game.playtimeMinutes)} h ${review}  ${(e.mark ?? '').padEnd(9)} ${e.game.name}${tags ? `  (${tags})` : ''}`)
      }
      console.log(`(${Math.min(limit, rows.length)} of ${rows.length})`)
      return
    }
    case 'mark': {
      const [mark, ...ids] = rest
      if (mark !== 'clear' && !isMark(mark)) throw new Error(`Mark must be one of: ${MARKS.join(', ')}, clear.`)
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
