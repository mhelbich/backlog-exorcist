import { beforeEach, describe, expect, it } from 'vitest'
import {
  APP_TYPE,
  createLibraryService,
  createSteamSyncService,
  createSteamWebApi,
  InvalidSyncRuleError,
  linkedGroup,
  newStatusGroup,
  normalizeStatusNames,
  parseStatusGroup,
  RECOMMENDED_STATUSES,
  resolveStatuses,
  statusChanges,
  statusesOf,
  type ClientApp,
  type LibraryService,
  type PendingChange,
  type ResolvedStatus,
  type StatusGroup,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage } from '../src/testing/fakes.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const WARFRAME = 230410
const PORTAL = 400

const member = (appId: number, collection: string, isMember = true): PendingChange => ({ kind: 'collection', appId, collection, member: isMember })
const status = (key: string, name: string, collectionId: string | null = `uc-${key}`) => ({ key, name, collectionId })
const resolved = (key: string, name: string, state: ResolvedStatus['state'] = 'linked'): ResolvedStatus => ({ key, name, collectionId: `uc-${key}`, state })

describe('status group rules', () => {
  const group: StatusGroup = { statuses: [status('playing', 'Playing'), status('done', 'Completed'), status('next', 'Play next', null)] }

  it('follows renames by ID, links by name, and knows queued and missing collections', () => {
    const collections = [
      { id: 'uc-playing', name: 'Now playing', writable: true },
      { id: 'uc-done', name: 'Completed', writable: true },
      { id: 'uc-next', name: 'Play next', writable: true },
    ]
    expect(resolveStatuses(group, collections, [])).toEqual([
      { key: 'playing', name: 'Now playing', collectionId: 'uc-playing', state: 'linked' },
      { key: 'done', name: 'Completed', collectionId: 'uc-done', state: 'linked' },
      { key: 'next', name: 'Play next', collectionId: 'uc-next', state: 'linked' },
    ])
    // A queued rename shows the new name; a queued delete makes it missing.
    const edited = resolveStatuses(group, collections, [
      { kind: 'rename', id: 'uc-playing', from: 'Now playing', to: 'Playing' },
      { kind: 'delete', id: 'uc-done', name: 'Completed' },
    ])
    expect(edited.map((s) => [s.name, s.state])).toEqual([
      ['Playing', 'linked'],
      ['Completed', 'missing'],
      ['Play next', 'linked'],
    ])
    // Not there yet: queued when its creation is queued, missing otherwise.
    expect(resolveStatuses(group, [], [{ kind: 'create', name: 'Play next' }]).map((s) => s.state)).toEqual(['missing', 'missing', 'queued'])
  })

  it('stores IDs that resolving found', () => {
    const found = resolveStatuses(group, [{ id: 'uc-next', name: 'Play next', writable: true }], [])
    expect(linkedGroup(group, found)?.statuses[2]).toEqual(status('next', 'Play next', 'uc-next'))
    expect(linkedGroup(group, resolveStatuses(group, [], []))).toBeNull()
  })

  it('gives a game exactly one status: into its collection, out of the others', () => {
    const statuses = [resolved('playing', 'Playing'), resolved('done', 'Completed'), resolved('gone', 'Dropped', 'missing')]
    const none = { collections: ['Coop'], pendingAdd: [], pendingRemove: [] }
    expect(statusChanges(1, none, statuses, 'playing')).toEqual([member(1, 'Playing')])
    const playing = { collections: ['Playing'], pendingAdd: [], pendingRemove: [] }
    expect(statusChanges(1, playing, statuses, 'done')).toEqual([member(1, 'Playing', false), member(1, 'Completed')])
    expect(statusChanges(1, playing, statuses, null)).toEqual([member(1, 'Playing', false)])
    expect(statusChanges(1, playing, statuses, 'playing')).toEqual([])
    // A conflict (in two status collections) is resolved by setting one; queued additions count as in.
    const both = { collections: ['Playing'], pendingAdd: ['Completed'], pendingRemove: [] }
    expect(statusesOf(both, statuses)).toEqual(['playing', 'done'])
    expect(statusChanges(1, both, statuses, 'done')).toEqual([member(1, 'Playing', false)])
    // A queued removal counts as out.
    expect(statusesOf({ collections: ['Playing'], pendingAdd: [], pendingRemove: ['Playing'] }, statuses)).toEqual([])
  })

  it('checks names and builds a new group from existing collections and creates', () => {
    expect(normalizeStatusNames(['  Playing ', '', 'Done'])).toEqual(['Playing', 'Done'])
    expect(() => normalizeStatusNames(['Playing', 'playing'])).toThrow(InvalidSyncRuleError)
    expect(() => normalizeStatusNames([' '])).toThrow(InvalidSyncRuleError)
    expect(() => normalizeStatusNames(['a\nb'])).toThrow(InvalidSyncRuleError)

    const { group: fresh, creates } = newStatusGroup(RECOMMENDED_STATUSES, [{ id: 'uc-c', name: 'Completed', writable: true }])
    expect(fresh.statuses.map((s) => [s.name, s.collectionId])).toEqual([
      ['Playing', null],
      ['Play next', null],
      ['On hold', null],
      ['Completed', 'uc-c'],
      ['Dropped', null],
    ])
    expect(creates).toEqual(['Playing', 'Play next', 'On hold', 'Dropped'].map((name) => ({ kind: 'create', name })))
  })

  it('reads stored groups leniently', () => {
    expect(parseStatusGroup({ statuses: [status('a', 'A'), { key: 'Bad Key', name: 'B' }, { key: 'c', name: '  ' }, status('d', 'D', 'not-an-id')] })).toEqual({
      statuses: [status('a', 'A'), status('d', 'D', null)],
    })
    expect(parseStatusGroup({ statuses: [] })).toBeNull()
    expect(parseStatusGroup(null)).toBeNull()
  })
})

describe('status group in the sync service', () => {
  let library: LibraryService
  let bridge: FakeSteamClientBridge
  let storage: MemoryStorage

  function app(appId: number, name: string): ClientApp {
    return { appId, name, appType: APP_TYPE.game, parentAppId: null, inLibrary: true, playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: null, reviewPercent: null, metacriticScore: null, sizeOnDisk: null, ownerAccountId: null }
  }

  beforeEach(async () => {
    const http = new FakeHttpClient().on((url) => (url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined))
    bridge = new FakeSteamClientBridge()
    bridge.apps = [app(WARFRAME, 'Warframe'), app(PORTAL, 'Portal')]
    bridge.collections = [{ id: 'uc-done', name: 'Completed', dynamic: false, editable: true, appIds: [PORTAL] }]
    library = createLibraryService({ api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }), storage: new MemoryStorage(), bridge })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    await library.readFromSteam()
    storage = new MemoryStorage()
  })

  it('is opt-in, uses existing collections and queues the creation of the others', async () => {
    const sync = createSteamSyncService({ bridge, library, storage })
    await expect(sync.getStatusGroup()).resolves.toBeNull()

    const statuses = await sync.setupStatusGroup(['Playing', 'Completed'])
    expect(statuses.map((s) => [s.name, s.state])).toEqual([
      ['Playing', 'queued'],
      ['Completed', 'linked'],
    ])
    await expect(sync.edits()).resolves.toEqual([{ kind: 'create', name: 'Playing' }])

    // Once Steam has the collection, the status links to its ID and follows renames.
    bridge.collections.push({ id: 'uc-play', name: 'Playing', dynamic: false, editable: true, appIds: [] })
    await library.readFromSteam()
    expect((await sync.getStatusGroup())?.map((s) => [s.collectionId, s.state])).toEqual([
      ['uc-play', 'linked'],
      ['uc-done', 'linked'],
    ])
    bridge.collections = bridge.collections.map((c) => (c.id === 'uc-play' ? { ...c, name: 'Now playing' } : c))
    await library.readFromSteam()
    expect((await sync.getStatusGroup())?.[0]?.name).toBe('Now playing')

    await sync.removeStatusGroup()
    await expect(sync.getStatusGroup()).resolves.toBeNull()
  })

  it('sets a status exclusively, as queued collection changes', async () => {
    bridge.collections.push({ id: 'uc-play', name: 'Playing', dynamic: false, editable: true, appIds: [] })
    await library.readFromSteam()
    const sync = createSteamSyncService({ bridge, library, storage })
    const [playing, done] = await sync.setupStatusGroup(['Playing', 'Completed'])

    // Portal is in Completed in Steam; Warframe in nothing.
    await expect(sync.setStatus([PORTAL, WARFRAME], playing?.key ?? null)).resolves.toEqual([
      member(PORTAL, 'Playing'),
      member(PORTAL, 'Completed', false),
      member(WARFRAME, 'Playing'),
    ])
    // Changing again replaces the queued changes instead of stacking them.
    await expect(sync.setStatus([WARFRAME], done?.key ?? null)).resolves.toEqual([
      member(PORTAL, 'Playing'),
      member(PORTAL, 'Completed', false),
      member(WARFRAME, 'Completed'),
    ])
    // No status: out of every status collection, so the queued removal from Completed (where Steam has it) stays.
    await expect(sync.setStatus([PORTAL], null)).resolves.toEqual([member(PORTAL, 'Completed', false), member(WARFRAME, 'Completed')])
    await expect(sync.setStatus([PORTAL], 'nope')).rejects.toBeInstanceOf(InvalidSyncRuleError)
  })
})
