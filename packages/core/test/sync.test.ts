import { beforeEach, describe, expect, it } from 'vitest'
import {
  APP_TYPE,
  automationsFromRules,
  changeCount,
  changesFromAutomations,
  createLibraryService,
  createSteamSyncService,
  createSteamWebApi,
  DEFAULT_AUTOMATIONS,
  DEFAULT_SYNC_RULES,
  InvalidSyncRuleError,
  isComplete,
  loadAutomations,
  mergeChanges,
  newAutomation,
  normalizeAutomations,
  NoProfileError,
  parseAutomations,
  parsePendingChanges,
  parseSyncRules,
  planChanges,
  ruleChanges,
  saveAutomations,
  withoutChanges,
  type Automation,
  type ClientApp,
  type LibraryService,
  type PendingChange,
  type SteamSyncService,
  type SteamClientCollection,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage } from '../src/testing/fakes.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const WARFRAME = 230410
const ORI = 1057090
const PORTAL = 400
const NAMELESS = 999999
const PLAYTEST = 555001
const TEST_SERVER = 555002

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
    metacriticScore: null,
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

/** The pending changes without their origins. */
const changesOf = async (sync: SteamSyncService) => (await sync.pending()).map((i) => i.change)

const automation = (partial: Partial<Automation>): Automation => ({
  id: 'test',
  enabled: true,
  marks: [],
  kinds: [],
  visibility: 'unchanged',
  collection: null,
  removeFrom: null,
  ...partial,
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

  describe('automations', () => {
    const enabled = DEFAULT_AUTOMATIONS.filter((a) => a.enabled)

    it('presets: junk hidden; play status is the status group, not an automation', async () => {
      await library.setMark([ORI], 'junk')
      await library.setMark([NAMELESS], 'keep')

      const view = await library.getLibrary()
      expect(changesFromAutomations(view?.entries ?? [], enabled)).toEqual([hide(ORI)])
      expect(DEFAULT_AUTOMATIONS.map((a) => a.id)).toEqual(['junk', 'playtests'])
    })

    it('drop stored automations that only matched the former play next and completed marks', () => {
      expect(
        parseAutomations([
          { id: 'play-next', enabled: true, marks: ['play-next'], kinds: [], visibility: 'unhide', collection: 'Play next' },
          { id: 'mixed', enabled: true, marks: ['completed', 'junk'], kinds: [], visibility: 'hide', collection: null },
          { id: 'kinds', enabled: true, marks: ['completed'], kinds: ['demo'], visibility: 'hide', collection: null },
        ]).map((a) => [a.id, a.marks, a.kinds]),
      ).toEqual([
        ['mixed', ['junk'], []],
        ['kinds', [], ['demo']],
      ])
    })

    it('match app kinds from the last Steam read, alone or together with marks', async () => {
      bridge.apps.push(
        { ...app(PLAYTEST, 'Deadzone Playtest'), appType: APP_TYPE.beta },
        app(TEST_SERVER, 'Rainbow Six Siege - Test Server'),
      )
      const playtests = automation({ kinds: ['playtest', 'test-server'], visibility: 'hide' })
      const keptGames = automation({ marks: ['keep'], kinds: ['game'], collection: 'Keepers' })
      await library.setMark([WARFRAME, TEST_SERVER], 'keep')

      // Kinds come from the Steam client: before a read, nothing matches them.
      expect(changesFromAutomations((await library.getLibrary())?.entries ?? [], [playtests])).toEqual([])

      await library.readFromSteam()
      const entries = (await library.getLibrary())?.entries ?? []
      expect(changesFromAutomations(entries, [playtests])).toEqual([hide(PLAYTEST), hide(TEST_SERVER)])
      // The test server is marked keep too, but it isn't a game.
      expect(changesFromAutomations(entries, [keptGames])).toEqual([member(WARFRAME, 'Keepers')])
    })

    it('take games out of a named collection, alone or together with adding to another (ADR 0025)', async () => {
      await library.setMark([ORI], 'junk')
      const entries = (await library.getLibrary())?.entries ?? []
      const junk = automation({ marks: ['junk'], visibility: 'hide', collection: 'Junk pile', removeFrom: 'Games' })
      expect(isComplete(automation({ marks: ['junk'], removeFrom: 'Games' }))).toBe(true)
      expect(changesFromAutomations(entries, [junk])).toEqual([hide(ORI), member(ORI, 'Junk pile'), member(ORI, 'Games', false)])
      // Add against remove for the same collection: the later rule wins, as with hide and unhide.
      const keep = automation({ id: 'keep', marks: ['junk'], collection: 'Games' })
      expect(mergeChanges([], changesFromAutomations(entries, [junk, keep]))).toContainEqual(member(ORI, 'Games'))
      expect(() => normalizeAutomations([automation({ collection: 'Games', removeFrom: ' Games ' })])).toThrow(InvalidSyncRuleError)
      // Stored before the field existed: no removal.
      expect(parseAutomations([{ id: 'old', enabled: true, marks: ['junk'], kinds: [], visibility: 'hide', collection: null }])).toEqual([
        automation({ id: 'old', marks: ['junk'], visibility: 'hide' }),
      ])
    })

    it('do nothing until they have a condition and an action', async () => {
      await library.setMark([ORI], 'junk')
      const entries = (await library.getLibrary())?.entries ?? []
      const noCondition = automation({ visibility: 'hide' })
      const noAction = automation({ marks: ['junk'] })
      expect([isComplete(noCondition), isComplete(noAction), isComplete(newAutomation())]).toEqual([false, false, false])
      expect(changesFromAutomations(entries, [noCondition, noAction])).toEqual([])
    })

    it('let the later automation win when two disagree', async () => {
      await library.setMark([ORI], 'junk')
      const entries = (await library.getLibrary())?.entries ?? []
      const later = automation({ id: 'later', marks: ['junk'], visibility: 'unhide' })
      expect(mergeChanges([], changesFromAutomations(entries, [...enabled, later]))).toEqual([hide(ORI, false)])
    })

    it('ask only for what Steam does not show, queued edits and exceptions winning', async () => {
      await library.setMark([ORI, PORTAL, WARFRAME], 'junk')
      bridge.hidden.add(PORTAL)
      await library.readFromSteam()
      const entries = (await library.getLibrary())?.entries ?? []
      const junk = automation({ id: 'junk', marks: ['junk'], visibility: 'hide' })
      // Portal is hidden already, Ori has a queued unhide, Warframe is excepted.
      const exceptions = [{ ruleId: 'junk', key: `hidden:${WARFRAME}` }]
      expect(ruleChanges(entries, [junk], [hide(ORI, false)], exceptions)).toEqual([])
      expect(ruleChanges(entries, [junk], [], [])).toEqual([
        { change: hide(WARFRAME), ruleId: 'junk' },
        { change: hide(ORI), ruleId: 'junk' },
      ])
      expect(ruleChanges(entries, [{ ...junk, enabled: false }], [], [])).toEqual([])
    })

    it('are validated when saved and read leniently', () => {
      expect(normalizeAutomations([automation({ marks: ['junk', 'junk', 'nope' as never], collection: '  Junk  ' })])).toEqual([
        automation({ marks: ['junk'], collection: 'Junk' }),
      ])
      expect(() => normalizeAutomations([automation({}), automation({})])).toThrow(InvalidSyncRuleError)
      expect(() => normalizeAutomations([automation({ id: 'Bad ID' })])).toThrow(InvalidSyncRuleError)
      expect(() => normalizeAutomations([automation({ collection: 'a\nb' })])).toThrow(InvalidSyncRuleError)

      expect(
        parseAutomations([
          automation({ id: 'ok', kinds: ['playtest'], visibility: 'hide' }),
          { id: 'ok', visibility: 'hide' },
          { id: 'x', visibility: 'explode' },
          { id: 'y', visibility: 'hide', collection: 'a\nb' },
          null,
        ]),
      ).toEqual([automation({ id: 'ok', kinds: ['playtest'], visibility: 'hide' })])
      expect(parseAutomations('nope')).toEqual(DEFAULT_AUTOMATIONS)
    })

    it('take over the former rules per mark until the user saves', async () => {
      await storage.set('sync.rules.v1', JSON.stringify({ ...DEFAULT_SYNC_RULES, keep: { visibility: 'unchanged', collection: 'Keepers' }, junk: { visibility: 'unchanged', collection: null } }))
      const migrated = await loadAutomations(storage)
      expect(migrated.map((a) => a.id)).toEqual(['keep', 'playtests'])
      expect(migrated[0]).toEqual(automation({ id: 'keep', marks: ['keep'], collection: 'Keepers' }))
      expect(migrated.at(-1)?.enabled).toBe(false)

      await saveAutomations(storage, migrated)
      await expect(storage.get('sync.rules.v1')).resolves.toBeNull()
      await expect(loadAutomations(storage)).resolves.toEqual(migrated)
      expect(automationsFromRules(parseSyncRules(null)).map((a) => a.id)).toEqual(DEFAULT_AUTOMATIONS.map((a) => a.id))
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
      await expect(changesOf(sync)).resolves.toEqual(queue)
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

      await expect(sync.apply(plan)).resolves.toEqual({ applied: 5, failures: [], editFailures: [] })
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
      await expect(changesOf(sync)).resolves.toEqual([hide(PORTAL), member(ORI, 'Recent')])
    })

    it('discards single changes or the whole queue', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await sync.queue([hide(ORI), hide(PORTAL)])
      expect((await sync.discard([hide(ORI)])).map((i) => i.change)).toEqual([hide(PORTAL)])
      await sync.clearPending()
      await expect(sync.pending()).resolves.toEqual([])
    })

    it('lists what enabled rules ask for as soon as a game matches, and takes it back when it stops', async () => {
      bridge.apps.push({ ...app(PLAYTEST, 'Deadzone Playtest'), appType: APP_TYPE.beta })
      await library.readFromSteam()
      const sync = createSteamSyncService({ bridge, library, storage })
      await sync.queue([member(PORTAL, 'Coop')])

      await library.setMark([ORI], 'junk')
      // The playtests preset is off, so the playtest stays untouched.
      await expect(sync.pending()).resolves.toEqual([
        { change: member(PORTAL, 'Coop'), origin: { kind: 'you' } },
        { change: hide(ORI), origin: { kind: 'rule', ruleId: 'junk' } },
      ])
      // Nothing is stored for the rule.
      await expect(storage.get('sync.pending.v1')).resolves.not.toContain(String(ORI))

      await library.setMark([ORI], null)
      await expect(changesOf(sync)).resolves.toEqual([member(PORTAL, 'Coop')])
    })

    it('keeps a discarded rule change out while the game matches, and asks again after it stopped', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await library.setMark([ORI, PORTAL], 'junk')

      await sync.discard([hide(ORI)])
      await expect(changesOf(sync)).resolves.toEqual([hide(PORTAL)])
      await expect(sync.ruleExceptions()).resolves.toEqual([{ ruleId: 'junk', key: `hidden:${ORI}` }])

      // Marked Keep: no longer matches, so the exception ends; Junk again asks again.
      await library.setMark([ORI], 'keep')
      await expect(sync.ruleExceptions()).resolves.toEqual([])
      await library.setMark([ORI], 'junk')
      await expect(changesOf(sync)).resolves.toEqual([hide(ORI), hide(PORTAL)])

      // Discarding everything excepts the rule changes too; clearing a rule's exceptions brings them back.
      await sync.clearPending()
      await expect(sync.pending()).resolves.toEqual([])
      await sync.clearRuleExceptions('junk')
      await expect(changesOf(sync)).resolves.toEqual([hide(ORI), hide(PORTAL)])
    })

    it('previews and applies rule changes with the queue; applied ones are no longer asked for', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await library.setMark([ORI], 'junk')
      await sync.queue([member(WARFRAME, 'Coop')])

      const { plan, changes } = await sync.preview()
      expect(changes).toBe(2)
      expect(plan.hide.map((g) => g.appId)).toEqual([ORI])
      await expect(sync.apply(plan)).resolves.toMatchObject({ applied: 2 })
      expect([...bridge.hidden]).toEqual([ORI])
      await expect(sync.pending()).resolves.toEqual([])
    })

    it('refuses rules that remove games from a status collection', async () => {
      bridge.collections = [collection({ name: 'Playing' })]
      await library.readFromSteam()
      const sync = createSteamSyncService({ bridge, library, storage })
      await sync.setupStatusGroup(['Playing'])
      await expect(sync.saveAutomations([automation({ marks: ['junk'], removeFrom: 'Playing' })])).rejects.toBeInstanceOf(InvalidSyncRuleError)
      await expect(sync.saveAutomations([automation({ marks: ['junk'], removeFrom: 'Games' })])).resolves.toHaveLength(1)
    })

    it('labels queued changes into a status collection as coming from the status', async () => {
      bridge.collections = [collection({ name: 'Playing' })]
      await library.readFromSteam()
      const sync = createSteamSyncService({ bridge, library, storage })
      await sync.setupStatusGroup(['Playing'])
      await sync.queue([member(ORI, 'Playing'), member(ORI, 'Coop')])
      expect((await sync.pending()).map((i) => i.origin)).toEqual([{ kind: 'status', status: 'Playing' }, { kind: 'you' }])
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
      bridge.afterRestart = [{ kind: 'unavailable' }, { kind: 'loading' }, { kind: 'loading' }, { kind: 'ready' }]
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

  describe('stored automations and the former rules', () => {
    it('are stored, validated and reset by the service', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await expect(sync.getAutomations()).resolves.toEqual(DEFAULT_AUTOMATIONS)

      const saved = await sync.saveAutomations([automation({ id: 'keep', marks: ['keep'], collection: '  Keepers  ' })])
      expect(saved[0]?.collection).toBe('Keepers')
      await expect(sync.getAutomations()).resolves.toEqual(saved)

      await library.setMark([WARFRAME], 'keep')
      await expect(changesOf(sync)).resolves.toEqual([member(WARFRAME, 'Keepers')])

      await expect(sync.saveAutomations([automation({ collection: 'x'.repeat(101) })])).rejects.toBeInstanceOf(InvalidSyncRuleError)
      await expect(sync.resetAutomations()).resolves.toEqual(DEFAULT_AUTOMATIONS)
      await expect(sync.getAutomations()).resolves.toEqual(DEFAULT_AUTOMATIONS)
    })

    it('fall back to the default per mark when stored data is broken', () => {
      const rules = parseSyncRules({ keep: { visibility: 'hide', collection: '  ' }, junk: { visibility: 'explode' }, completed: 'nope' })
      expect(rules.keep).toEqual({ visibility: 'hide', collection: null })
      expect(rules.junk).toEqual(DEFAULT_SYNC_RULES.junk)
      // Rules for the former marks are ignored.
      expect(Object.keys(rules)).toEqual(['keep', 'junk'])
      expect(parseSyncRules(null)).toEqual(DEFAULT_SYNC_RULES)
    })
  })
})
