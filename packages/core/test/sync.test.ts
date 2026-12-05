import { beforeEach, describe, expect, it } from 'vitest'
import {
  APP_TYPE,
  changeCount,
  changesFromMarks,
  createLibraryService,
  createSteamSyncService,
  createSteamWebApi,
  DEFAULT_SYNC_RULES,
  InvalidSyncRuleError,
  mergeChanges,
  NoProfileError,
  parsePendingChanges,
  parseSyncRules,
  planChanges,
  withoutChanges,
  type ClientApp,
  type LibraryService,
  type PendingChange,
  type SteamClientCollection,
  type SyncRules,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage } from '../src/testing/fakes.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const WARFRAME = 230410
const ORI = 1057090
const PORTAL = 400
const NAMELESS = 999999

function collection(partial: Partial<SteamClientCollection> & Pick<SteamClientCollection, 'name'>): SteamClientCollection {
  return { id: `uc-${partial.name}`, dynamic: false, editable: true, appIds: [], ...partial }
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
    sizeOnDisk: null,
    ownerAccountId: null,
  }
}

const hide = (appId: number, hidden = true): PendingChange => ({ kind: 'hidden', appId, hidden })
const member = (appId: number, name: string, isMember = true): PendingChange => ({
  kind: 'collection',
  appId,
  collection: name,
  member: isMember,
})

describe('pending changes', () => {
  let library: LibraryService
  let bridge: FakeSteamClientBridge
  let storage: MemoryStorage

  beforeEach(async () => {
    const http = new FakeHttpClient().on((url) =>
      url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined,
    )
    bridge = new FakeSteamClientBridge()
    bridge.apps = [app(WARFRAME, 'Warframe'), app(ORI, 'Ori and the Will of the Wisps'), app(PORTAL, 'Portal')]
    library = createLibraryService({
      api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }),
      storage: new MemoryStorage(),
      bridge,
    })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    storage = new MemoryStorage()
  })

  describe('the queue', () => {
    it('keeps the last edit per app and visibility or collection', () => {
      const queue = mergeChanges([hide(ORI), member(PORTAL, 'Coop')], [hide(ORI, false), member(PORTAL, 'Solo')])
      expect(queue).toEqual([member(PORTAL, 'Coop'), hide(ORI, false), member(PORTAL, 'Solo')])
    })

    it('removes only exactly the given changes', () => {
      const queue = [hide(ORI, false), member(PORTAL, 'Coop')]
      // hide(ORI) was edited to an unhide in the meantime, so it stays.
      expect(withoutChanges(queue, [hide(ORI), member(PORTAL, 'Coop')])).toEqual([hide(ORI, false)])
    })

    it('drops broken stored entries one by one', () => {
      expect(
        parsePendingChanges([
          hide(ORI),
          { kind: 'hidden', appId: 'x', hidden: true },
          { kind: 'collection', appId: PORTAL, collection: '  Coop ', member: true },
          { kind: 'collection', appId: PORTAL, collection: 'a\nb', member: true },
          { kind: 'explode' },
          null,
        ]),
      ).toEqual([hide(ORI), member(PORTAL, 'Coop')])
      expect(parsePendingChanges({})).toEqual([])
    })
  })

  describe('changesFromMarks', () => {
    it('follows the default rules: junk hidden, play next unhidden and collected, completed collected', async () => {
      await library.setMark([ORI], 'junk')
      await library.setMark([PORTAL], 'play-next')
      await library.setMark([WARFRAME], 'completed')
      await library.setMark([NAMELESS], 'keep')

      const view = await library.getLibrary()
      expect(changesFromMarks(view?.entries ?? [])).toEqual([
        hide(ORI),
        hide(PORTAL, false),
        member(PORTAL, 'Play next'),
        member(WARFRAME, 'Completed'),
      ])
    })

    it('follows the user: keep into a collection, completed hidden, play next left alone', async () => {
      await library.setMark([WARFRAME], 'keep')
      await library.setMark([ORI], 'completed')
      await library.setMark([PORTAL], 'play-next')
      const rules: SyncRules = {
        ...DEFAULT_SYNC_RULES,
        keep: { visibility: 'unchanged', collection: 'Games' },
        completed: { visibility: 'hide', collection: null },
        'play-next': { visibility: 'unchanged', collection: null },
      }

      const view = await library.getLibrary()
      expect(changesFromMarks(view?.entries ?? [], rules)).toEqual([member(WARFRAME, 'Games'), hide(ORI)])
    })
  })

  describe('planChanges', () => {
    it('sorts the queue into writes, changes Steam already has and changes it cannot take', () => {
      const queue = [
        hide(ORI),
        hide(PORTAL, false),
        hide(WARFRAME),
        member(WARFRAME, 'Coop'),
        member(PORTAL, 'Coop', false),
        member(ORI, 'Coop', false),
        member(ORI, 'New one'),
        member(ORI, 'Gone', false),
        member(PORTAL, 'Recent'),
        member(WARFRAME, 'Recent', false),
      ]
      const plan = planChanges(
        queue,
        {
          hidden: [PORTAL, WARFRAME],
          collections: [
            collection({ name: 'Coop', id: 'uc-coop', appIds: [PORTAL] }),
            collection({ name: 'Recent', dynamic: true, appIds: [WARFRAME] }),
          ],
        },
        (id) => `#${id}`,
      )

      expect(plan.hide).toEqual([{ appId: ORI, name: `#${ORI}` }])
      expect(plan.unhide).toEqual([{ appId: PORTAL, name: `#${PORTAL}` }])
      expect(plan.collections).toEqual([
        { name: 'Coop', existingId: 'uc-coop', add: [{ appId: WARFRAME, name: `#${WARFRAME}` }], remove: [{ appId: PORTAL, name: `#${PORTAL}` }] },
        { name: 'New one', existingId: null, add: [{ appId: ORI, name: `#${ORI}` }], remove: [] },
      ])
      expect(plan.done).toEqual([hide(WARFRAME), member(ORI, 'Coop', false), member(ORI, 'Gone', false)])
      expect(plan.skipped.map((s) => s.change)).toEqual([member(PORTAL, 'Recent'), member(WARFRAME, 'Recent', false)])
      expect(plan.skipped[0]?.reason).toContain('"Recent"')
      expect(changeCount(plan)).toBe(5)
    })
  })

  describe('service', () => {
    it('queues edits, dropping what the stored snapshot already shows', async () => {
      bridge.hidden.add(ORI)
      bridge.collections = [collection({ name: 'Coop', appIds: [PORTAL] })]
      await library.readFromSteam()
      const sync = createSteamSyncService({ bridge, library, storage })

      const queue = await sync.queue([hide(ORI), hide(PORTAL), member(PORTAL, 'Coop'), member(WARFRAME, '  Coop  ')])

      expect(queue).toEqual([hide(PORTAL), member(WARFRAME, 'Coop')])
      await expect(sync.pending()).resolves.toEqual(queue)
      // Undoing a queued edit removes it, because Steam already looks like that.
      await expect(sync.queue([hide(PORTAL, false)])).resolves.toEqual([member(WARFRAME, 'Coop')])
      await expect(sync.queue([member(ORI, 'a\nb')])).rejects.toBeInstanceOf(InvalidSyncRuleError)
      // Nothing was written to Steam.
      expect(bridge.calls).toEqual(['readState'])
    })

    it('previews against fresh state, applies exactly the plan and empties the queue', async () => {
      bridge.hidden.add(PORTAL)
      bridge.collections = [collection({ name: 'Coop', appIds: [PORTAL] })]
      const sync = createSteamSyncService({ bridge, library, storage })
      await sync.queue([hide(ORI), hide(PORTAL, false), member(WARFRAME, 'Coop'), member(PORTAL, 'Coop', false), member(ORI, 'Junk pile')])

      const { plan, changes } = await sync.preview()
      expect(changes).toBe(5)
      expect(plan.hide).toEqual([{ appId: ORI, name: 'Ori and the Will of the Wisps' }])
      // The preview only reads.
      expect(bridge.calls).toEqual(['readState'])

      await expect(sync.apply(plan)).resolves.toEqual({ applied: 5, failures: [] })
      expect(bridge.calls.slice(1)).toEqual([
        `setHidden(${ORI}, true)`,
        `setHidden(${PORTAL}, false)`,
        `addToCollection(Coop, ${WARFRAME})`,
        `removeFromCollection(Coop, ${PORTAL})`,
        `addToCollection(Junk pile, ${ORI})`,
        'readState',
      ])
      expect([...bridge.hidden]).toEqual([ORI])
      await expect(sync.pending()).resolves.toEqual([])
      // The library shows the state read back.
      const view = await library.getLibrary()
      expect(view?.entries.find((e) => e.game.appId === WARFRAME)?.steam?.collections).toEqual(['Coop'])
      expect((await sync.preview()).changes).toBe(0)
    })

    it('keeps failed and skipped changes queued, and drops the ones Steam already had', async () => {
      bridge.ignore.add(PORTAL)
      bridge.hidden.add(WARFRAME)
      bridge.collections = [collection({ name: 'Recent', dynamic: true })]
      const sync = createSteamSyncService({ bridge, library, storage })
      // Queued before the snapshot knew WARFRAME was hidden.
      await sync.queue([hide(ORI), hide(PORTAL), hide(WARFRAME), member(ORI, 'Recent')])

      const result = await sync.apply((await sync.preview()).plan)

      expect(result.applied).toBe(1)
      expect(result.failures).toEqual([{ game: { appId: PORTAL, name: 'Portal' }, change: hide(PORTAL) }])
      await expect(sync.pending()).resolves.toEqual([hide(PORTAL), member(ORI, 'Recent')])
    })

    it('discards single changes or the whole queue', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await sync.queue([hide(ORI), hide(PORTAL)])
      await expect(sync.discard([hide(ORI)])).resolves.toEqual([hide(PORTAL)])
      await sync.clearPending()
      await expect(sync.pending()).resolves.toEqual([])
    })

    it('queues what the mark rules ask for, once', async () => {
      await library.setMark([ORI], 'junk')
      await library.setMark([PORTAL], 'play-next')
      bridge.hidden.add(PORTAL)
      await library.readFromSteam()
      const sync = createSteamSyncService({ bridge, library, storage })

      const first = await sync.queueFromMarks()
      expect(first).toEqual({ pending: [hide(ORI), hide(PORTAL, false), member(PORTAL, 'Play next')], added: 3 })
      await expect(sync.queueFromMarks()).resolves.toMatchObject({ added: 0 })
    })

    it('needs a loaded library before it can preview', async () => {
      const sync = createSteamSyncService({
        bridge,
        library: { getLibrary: () => Promise.resolve(null), readFromSteam: () => library.readFromSteam() },
        storage,
      })
      await expect(sync.preview()).rejects.toBeInstanceOf(NoProfileError)
    })
  })

  describe('restarting Steam', () => {
    const noWait = { wait: () => Promise.resolve() }

    it('waits in debug mode until the client has loaded', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      bridge.afterRestart = [{ kind: 'api-changed', missing: ['appStore.allApps'] }, { kind: 'unavailable' }, { kind: 'ready' }]
      await expect(sync.restartSteam(true, noWait)).resolves.toEqual({ kind: 'ready' })
      expect(bridge.calls).toEqual(['restart(true)'])
    })

    it('gives up after the attempts and reports the last status', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      bridge.afterRestart = [{ kind: 'unavailable' }]
      const waits: number[] = []
      const status = await sync.restartSteam(true, { attempts: 3, wait: (ms) => (waits.push(ms), Promise.resolve()) })
      expect(status).toEqual({ kind: 'unavailable' })
      expect(waits).toEqual([1000, 1000])
    })

    it("doesn't wait when restarting normally", async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await expect(sync.restartSteam(false, noWait)).resolves.toEqual({ kind: 'unavailable' })
      expect(bridge.calls).toEqual(['restart(false)'])
    })
  })

  describe('rules', () => {
    it('are stored, validated and reset by the service', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await expect(sync.getRules()).resolves.toEqual(DEFAULT_SYNC_RULES)

      const saved = await sync.saveRules({ ...DEFAULT_SYNC_RULES, keep: { visibility: 'unchanged', collection: '  Keepers  ' } })
      expect(saved.keep.collection).toBe('Keepers')
      await expect(sync.getRules()).resolves.toEqual(saved)

      await library.setMark([WARFRAME], 'keep')
      expect((await sync.queueFromMarks()).pending).toEqual([member(WARFRAME, 'Keepers')])

      await expect(sync.saveRules({ ...DEFAULT_SYNC_RULES, keep: { visibility: 'unchanged', collection: 'a\nb' } })).rejects.toBeInstanceOf(InvalidSyncRuleError)
      await expect(sync.saveRules({ ...DEFAULT_SYNC_RULES, keep: { visibility: 'unchanged', collection: 'x'.repeat(101) } })).rejects.toBeInstanceOf(InvalidSyncRuleError)
      await expect(sync.resetRules()).resolves.toEqual(DEFAULT_SYNC_RULES)
      await expect(sync.getRules()).resolves.toEqual(DEFAULT_SYNC_RULES)
    })

    it('fall back to the default per mark when stored data is broken', () => {
      const rules = parseSyncRules({ keep: { visibility: 'hide', collection: '  ' }, junk: { visibility: 'explode' }, completed: 'nope' })
      expect(rules.keep).toEqual({ visibility: 'hide', collection: null })
      expect(rules.junk).toEqual(DEFAULT_SYNC_RULES.junk)
      expect(rules.completed).toEqual(DEFAULT_SYNC_RULES.completed)
      expect(parseSyncRules(null)).toEqual(DEFAULT_SYNC_RULES)
    })
  })
})
