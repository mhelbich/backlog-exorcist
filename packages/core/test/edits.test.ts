import { beforeEach, describe, expect, it } from 'vitest'
import {
  APP_TYPE,
  createLibraryService,
  createSteamSyncService,
  createSteamWebApi,
  discardEdits,
  parseEdits,
  planChanges,
  queueEdit,
  queuedCollectionNames,
  type ClientApp,
  type CollectionEdit,
  type LibraryService,
  type PendingChange,
  type SteamClientCollection,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage } from '../src/testing/fakes.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const WARFRAME = 230410
const ORI = 1057090
const PORTAL = 400

const add = (appId: number, collection: string, member = true): PendingChange => ({ kind: 'collection', appId, collection, member })
const rename = (id: string, from: string, to: string): CollectionEdit => ({ kind: 'rename', id, from, to })
const remove = (id: string, name: string): CollectionEdit => ({ kind: 'delete', id, name })
const create = (name: string): CollectionEdit => ({ kind: 'create', name })

function collection(id: string, name: string, appIds: number[] = [], dynamic = false): SteamClientCollection {
  return { id, name, dynamic, editable: !dynamic, appIds }
}

function app(appId: number, name: string): ClientApp {
  return {
    appId,
    name,
    appType: APP_TYPE.game,
    parentAppId: null,
    inLibrary: true,
    playtimeMinutes: 0,
    lastPlayedAt: null,
    purchasedAt: null,
    reviewPercent: null,
    metacriticScore: null,
    sizeOnDisk: null,
    ownerAccountId: null,
  }
}

describe('collection edits in the queue', () => {
  it('move queued game changes along with a rename, and back when it is discarded', () => {
    const queue = { changes: [add(ORI, 'Coop'), add(PORTAL, 'Solo')], edits: [] }
    const renamed = queueEdit(queue, rename('uc-1', 'Coop', 'Co-op'))
    expect(renamed).toEqual({ changes: [add(ORI, 'Co-op'), add(PORTAL, 'Solo')], edits: [rename('uc-1', 'Coop', 'Co-op')] })
    expect(discardEdits(renamed, renamed.edits)).toEqual({ changes: [add(ORI, 'Coop'), add(PORTAL, 'Solo')], edits: [] })
  })

  it("keep Steam's name across two renames and drop a rename back to it", () => {
    const once = queueEdit({ changes: [add(ORI, 'Coop')], edits: [] }, rename('uc-1', 'Coop', 'Co-op'))
    const twice = queueEdit(once, rename('uc-1', 'Co-op', 'Together'))
    expect(twice).toEqual({ changes: [add(ORI, 'Together')], edits: [rename('uc-1', 'Coop', 'Together')] })
    expect(queueEdit(twice, rename('uc-1', 'Together', 'Coop'))).toEqual({ changes: [add(ORI, 'Coop')], edits: [] })
  })

  it('drop the game changes of a deleted collection, also under its queued name', () => {
    const renamed = queueEdit({ changes: [add(ORI, 'Coop'), add(PORTAL, 'Solo')], edits: [] }, rename('uc-1', 'Coop', 'Co-op'))
    expect(queueEdit(renamed, remove('uc-1', 'Co-op'))).toEqual({ changes: [add(PORTAL, 'Solo')], edits: [remove('uc-1', 'Coop')] })
  })

  it('refuse bad IDs and names, and drop broken stored entries', () => {
    expect(() => queueEdit({ changes: [], edits: [] }, remove('favorite', 'Favorites'))).toThrow(RangeError)
    expect(() => queueEdit({ changes: [], edits: [] }, remove('uc-a"b', 'Quoted'))).toThrow(RangeError)
    // A real ID from Steam: not only letters and digits.
    expect(queueEdit({ changes: [], edits: [] }, remove('uc-J*+StnrgTpMgs', 'bx-test')).edits).toHaveLength(1)
    expect(() => queueEdit({ changes: [], edits: [] }, create('  '))).toThrow(RangeError)
    expect(parseEdits([create(' Coop '), { kind: 'delete', id: 'hidden', name: 'x' }, { kind: 'explode' }, null])).toEqual([create('Coop')])
  })

  it('list collection names as the queue will leave them', () => {
    const collections = [collection('uc-1', 'Coop'), collection('uc-2', 'Solo'), collection('favorite', 'Favorites')]
    const names = queuedCollectionNames(collections, [rename('uc-1', 'Coop', 'Co-op'), remove('uc-2', 'Solo'), create('New')])
    expect(names).toEqual(['Co-op', 'Favorites', 'New'])
  })
})

describe('planning collection edits', () => {
  const state = {
    hidden: [],
    collections: [collection('uc-1', 'Coop', [ORI]), collection('uc-2', 'Old'), collection('uc-3', 'Deck verified', [], true)],
  }

  it('judges game changes against the collections as the edits leave them', () => {
    const plan = planChanges([add(ORI, 'Co-op'), add(PORTAL, 'Co-op'), add(WARFRAME, 'Fresh')], state, undefined, [
      rename('uc-1', 'Coop', 'Co-op'),
      create('Fresh'),
    ])
    expect(plan.edits).toEqual([rename('uc-1', 'Coop', 'Co-op'), create('Fresh')])
    // Ori is in Coop already, so after the rename it's in Co-op: done.
    expect(plan.done).toEqual([add(ORI, 'Co-op')])
    expect(plan.collections).toEqual([
      { name: 'Co-op', existingId: 'uc-1', add: [{ appId: PORTAL, name: `App ${PORTAL}` }], remove: [] },
      { name: 'Fresh', existingId: null, add: [{ appId: WARFRAME, name: `App ${WARFRAME}` }], remove: [] },
    ])
  })

  it('sorts edits into done, to write and skipped', () => {
    const plan = planChanges([], state, undefined, [
      create('Coop'),
      remove('uc-9', 'Gone'),
      rename('uc-8', 'Missing', 'X'),
      rename('uc-3', 'Deck verified', 'Deck'),
      remove('uc-2', 'Old'),
    ])
    expect(plan.doneEdits).toEqual([create('Coop'), remove('uc-9', 'Gone')])
    expect(plan.edits).toEqual([remove('uc-2', 'Old')])
    expect(plan.skippedEdits.map((s) => s.edit)).toEqual([rename('uc-8', 'Missing', 'X'), rename('uc-3', 'Deck verified', 'Deck')])
  })
})

describe('applying collection edits', () => {
  let library: LibraryService
  let bridge: FakeSteamClientBridge
  let storage: MemoryStorage

  beforeEach(async () => {
    const http = new FakeHttpClient().on((url) =>
      url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined,
    )
    bridge = new FakeSteamClientBridge()
    bridge.apps = [app(WARFRAME, 'Warframe'), app(ORI, 'Ori and the Will of the Wisps'), app(PORTAL, 'Portal')]
    bridge.collections = [collection('uc-1', 'Coop', [ORI]), collection('uc-2', 'Old', [PORTAL])]
    library = createLibraryService({
      api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }),
      storage: new MemoryStorage(),
      bridge,
    })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    await library.readFromSteam()
    storage = new MemoryStorage()
  })

  it('creates and renames first, deletes last, and empties both queues', async () => {
    const sync = createSteamSyncService({ bridge, library, storage })
    await sync.queueEdit(rename('uc-1', 'Coop', 'Co-op'))
    await sync.queueEdit(create('Empty'))
    await sync.queueEdit(remove('uc-2', 'Old'))
    // Queued after the rename under the old name: follows it to "Co-op".
    await sync.queue([add(WARFRAME, 'Coop'), add(PORTAL, 'Old')])
    expect((await sync.pending()).map((i) => i.change)).toEqual([add(WARFRAME, 'Co-op')])

    const { plan, changes } = await sync.preview()
    expect(changes).toBe(4)
    bridge.calls.length = 0
    await expect(sync.apply(plan)).resolves.toEqual({ applied: 4, failures: [], editFailures: [] })
    expect(bridge.calls.filter((c) => c !== 'readState')).toEqual([
      'renameCollection(uc-1, Co-op)',
      'createCollection(Empty)',
      `addToCollection(Co-op, ${WARFRAME})`,
      'deleteCollection(uc-2)',
    ])
    expect(bridge.collections.map((c) => c.name)).toEqual(['Co-op', 'Empty'])
    await expect(sync.pending()).resolves.toEqual([])
    await expect(sync.edits()).resolves.toEqual([])
  })

  it('keeps edits Steam did not take', async () => {
    const sync = createSteamSyncService({ bridge, library, storage })
    await sync.queueEdit(rename('uc-1', 'Coop', 'Co-op'))
    const { plan } = await sync.preview()
    bridge.renameCollection = () => Promise.resolve()
    const result = await sync.apply(plan)
    expect(result.editFailures).toEqual([rename('uc-1', 'Coop', 'Co-op')])
    await expect(sync.edits()).resolves.toEqual([rename('uc-1', 'Coop', 'Co-op')])
  })
})
