import { describe, expect, it } from 'vitest'
import {
  ACTIVITY_MAX_ENTRIES,
  addActivity,
  createActivityLog,
  createLibraryService,
  createSteamSyncService,
  createSteamWebApi,
  diagnosticsReport,
  lastSteamChange,
  parseActivity,
  scrub,
  type ActivityEntry,
  type PendingChange,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage, type FakeRoute } from '../src/testing/fakes.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const WARFRAME = 230410
const ORI = 1057090
const at = (iso: string) => new Date(iso)
const hide = (appId: number): PendingChange => ({ kind: 'hidden', appId, hidden: true })

describe('activity', () => {
  it('merges marks of the same kind within a few minutes, and keeps others apart', () => {
    let log = addActivity([], { kind: 'marks', mark: 'junk', games: [{ appId: 1, name: 'A' }] }, at('2026-12-14T10:00:00Z'))
    log = addActivity(log, { kind: 'marks', mark: 'junk', games: [{ appId: 2, name: 'B' }] }, at('2026-12-14T10:03:00Z'))
    log = addActivity(log, { kind: 'marks', mark: 'keep', games: [{ appId: 3, name: 'C' }] }, at('2026-12-14T10:04:00Z'))
    log = addActivity(log, { kind: 'marks', mark: 'keep', games: [{ appId: 4, name: 'D' }] }, at('2026-12-14T10:20:00Z'))
    expect(log.map((e) => (e.kind === 'marks' ? e.games.map((g) => g.name).join('') : ''))).toEqual(['AB', 'C', 'D'])
  })

  it('drops entries older than 90 days and keeps at most the newest 2,000', () => {
    const old = addActivity([], { kind: 'rules', count: 1 }, at('2026-08-01T00:00:00Z'))
    expect(addActivity(old, { kind: 'status-group', names: null }, at('2026-12-14T00:00:00Z'))).toHaveLength(1)

    const many: ActivityEntry[] = Array.from({ length: ACTIVITY_MAX_ENTRIES }, (_, i) => ({
      kind: 'sync',
      source: 'library',
      count: i,
      ms: 1,
      at: at('2026-12-14T00:00:00Z'),
    }))
    const next = addActivity(many, { kind: 'sync', source: 'steam', count: 0, ms: 1 }, at('2026-12-14T00:00:01Z'))
    expect(next).toHaveLength(ACTIVITY_MAX_ENTRIES)
    expect(next.at(-1)).toMatchObject({ source: 'steam' })
  })

  it('stores and reads leniently', async () => {
    const storage = new MemoryStorage()
    const log = createActivityLog({ storage, clock: { now: () => at('2026-12-14T10:00:00Z') } })
    await log.record({ kind: 'error', area: 'store', message: 'Rate limited' })
    await expect(log.list()).resolves.toEqual([{ kind: 'error', area: 'store', message: 'Rate limited', at: at('2026-12-14T10:00:00Z') }])
    expect(parseActivity([{ kind: 'nope', at: '2026-12-14T10:00:00Z' }, { kind: 'rules', at: 'never', count: 1 }, null])).toEqual([])
  })

  it('finds the last change applied to a game', () => {
    const apply = (iso: string, origin: { kind: 'you' } | { kind: 'rule'; ruleId: string }): ActivityEntry => ({
      kind: 'apply',
      at: at(iso),
      changes: [{ appId: ORI, name: 'Ori', change: hide(ORI), origin }],
      failed: [],
      edits: [],
      failedEdits: [],
    })
    const log = [apply('2026-12-01T00:00:00Z', { kind: 'you' }), apply('2026-12-14T00:00:00Z', { kind: 'rule', ruleId: 'junk' })]
    expect(lastSteamChange(log, ORI)).toMatchObject({ origin: { kind: 'rule', ruleId: 'junk' }, at: at('2026-12-14T00:00:00Z') })
    expect(lastSteamChange(log, WARFRAME)).toBeNull()
  })

  it('scrubs keys, URL queries, SteamIDs and Windows user names from diagnostics', () => {
    expect(scrub(`GET https://api.steampowered.com/x/?key=${TEST_KEY}&steamid=${TEST_STEAM_ID} failed`)).toBe('GET https://api.steampowered.com/x/?… failed')
    // Real keys are 32 hexadecimal characters.
    const keyLike = '0123456789ABCDEF0123456789abcdef'
    expect(scrub(`key ${keyLike}, id ${TEST_STEAM_ID}, C:\\Users\\someone\\AppData`)).toBe('key [key-like value], id [SteamID], C:\\Users\\…\\AppData')
    const report = diagnosticsReport({
      version: '0.2.0',
      platform: 'Windows NT 10.0',
      steam: 'ready',
      games: 3,
      marked: 1,
      pending: 2,
      rules: 2,
      statusGroup: true,
      activity: [{ kind: 'error', area: 'steam', message: `Profile ${TEST_STEAM_ID} not found`, at: at('2026-12-14T10:00:00Z') }],
      now: at('2026-12-14T11:00:00Z'),
    })
    expect(report).toContain('- 2026-12-14 10:00:00 steam: Profile [SteamID] not found')
    expect(report).not.toContain(TEST_STEAM_ID)
  })
})

describe('activity from the services', () => {
  async function setup() {
    const routes: FakeRoute[] = [(url) => (url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined)]
    const storage = new MemoryStorage()
    const activity = createActivityLog({ storage })
    const bridge = new FakeSteamClientBridge()
    const library = createLibraryService({
      api: createSteamWebApi({ http: new FakeHttpClient(routes), apiKey: () => Promise.resolve(TEST_KEY) }),
      storage,
      bridge,
      activity,
    })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    const sync = createSteamSyncService({ bridge, library, storage, activity })
    return { library, sync, activity, bridge }
  }

  it('records syncs, marks with names, and applies with each change and where it came from', async () => {
    const { library, sync, activity, bridge } = await setup()
    await library.setMark([ORI], 'junk')
    await sync.queue([{ kind: 'collection', appId: WARFRAME, collection: 'Co-op', member: true }])
    await sync.apply((await sync.preview()).plan)

    const log = await activity.list()
    // The reads for the review and the apply are part of the apply: not recorded on their own.
    expect(log.map((e) => e.kind)).toEqual(['sync', 'marks', 'apply'])
    expect(log[1]).toMatchObject({ kind: 'marks', mark: 'junk', games: [{ appId: ORI, name: 'Ori and the Will of the Wisps' }] })
    const applied = log.at(-1)
    expect(applied?.kind === 'apply' ? applied.changes.map((c) => [c.appId, c.origin.kind]) : null).toEqual([
      [ORI, 'rule'],
      [WARFRAME, 'you'],
    ])
    expect([...bridge.hidden]).toEqual([ORI])
  })

  it('records errors from failed syncs and passes them on', async () => {
    const { library, activity } = await setup()
    await expect(library.readFromSteam()).resolves.toBeDefined()
    const failing = createLibraryService({
      api: createSteamWebApi({ http: new FakeHttpClient(), apiKey: () => Promise.resolve(TEST_KEY) }),
      storage: new MemoryStorage(),
      activity,
    })
    await failing.connectProfile(TEST_STEAM_ID)
    await expect(failing.refresh()).rejects.toThrow()
    expect((await activity.list()).at(-1)).toMatchObject({ kind: 'error', area: 'library' })
  })
})
