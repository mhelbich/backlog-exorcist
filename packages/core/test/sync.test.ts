import { beforeEach, describe, expect, it } from 'vitest'
import {
  changeCount,
  createLibraryService,
  createSteamSyncService,
  createSteamWebApi,
  DEFAULT_SYNC_RULES,
  InvalidSyncRuleError,
  NoProfileError,
  parseSyncRules,
  planSync,
  type SyncRules,
  type LibraryService,
  type SteamClientCollection,
  type SteamClientState,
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

describe('steam sync', () => {
  let library: LibraryService
  let bridge: FakeSteamClientBridge
  let storage: MemoryStorage

  beforeEach(async () => {
    const http = new FakeHttpClient().on((url) =>
      url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined,
    )
    library = createLibraryService({
      api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }),
      storage: new MemoryStorage(),
    })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    bridge = new FakeSteamClientBridge()
    storage = new MemoryStorage()
  })

  async function plan(state: Pick<SteamClientState, 'hidden' | 'collections'>, rules?: SyncRules) {
    const view = await library.getLibrary()
    return planSync(view?.entries ?? [], state, rules)
  }

  describe('planSync', () => {
    it('hides junk, unhides and collects play next, collects completed', async () => {
      await library.setMark([ORI, NAMELESS], 'junk')
      await library.setMark([PORTAL], 'play-next')
      await library.setMark([WARFRAME], 'completed')

      const result = await plan({ hidden: [PORTAL], collections: [] })

      expect(result.hide.map((g) => g.appId)).toEqual([ORI, NAMELESS])
      expect(result.unhide).toEqual([{ appId: PORTAL, name: 'Portal' }])
      expect(result.collections).toEqual([
        { name: 'Play next', existingId: null, add: [{ appId: PORTAL, name: 'Portal' }] },
        { name: 'Completed', existingId: null, add: [{ appId: WARFRAME, name: 'Warframe' }] },
      ])
      expect(changeCount(result)).toBe(5)
    })

    it('skips what Steam already has, and leaves keep and unmarked games alone', async () => {
      await library.setMark([ORI], 'junk')
      await library.setMark([PORTAL], 'play-next')
      await library.setMark([WARFRAME], 'keep')

      const result = await plan({
        hidden: [ORI, NAMELESS, WARFRAME],
        collections: [collection({ name: 'Play next', appIds: [PORTAL] })],
      })

      expect(changeCount(result)).toBe(0)
      expect(result.skipped).toEqual([])
    })

    it('adds to an existing static collection, but never to a dynamic or system one', async () => {
      await library.setMark([PORTAL], 'play-next')
      await library.setMark([WARFRAME], 'completed')

      const result = await plan({
        hidden: [],
        collections: [
          collection({ name: 'Play next', id: 'uc-abc', appIds: [ORI] }),
          collection({ name: 'Completed', dynamic: true }),
        ],
      })

      expect(result.collections).toEqual([{ name: 'Play next', existingId: 'uc-abc', add: [{ appId: PORTAL, name: 'Portal' }] }])
      expect(result.skipped).toEqual([expect.stringContaining('"Completed"')])
    })
  })

  describe('rules', () => {
    it('follow the user: keep into an existing collection, completed hidden, play next left alone', async () => {
      await library.setMark([WARFRAME], 'keep')
      await library.setMark([ORI], 'completed')
      await library.setMark([PORTAL], 'play-next')
      const rules: SyncRules = {
        ...DEFAULT_SYNC_RULES,
        keep: { visibility: 'unchanged', collection: 'Games' },
        completed: { visibility: 'hide', collection: null },
        'play-next': { visibility: 'unchanged', collection: null },
      }

      const result = await plan({ hidden: [PORTAL], collections: [collection({ name: 'Games', id: 'uc-games' })] }, rules)

      expect(result.hide).toEqual([{ appId: ORI, name: 'Ori and the Will of the Wisps' }])
      expect(result.unhide).toEqual([])
      expect(result.collections).toEqual([{ name: 'Games', existingId: 'uc-games', add: [{ appId: WARFRAME, name: 'Warframe' }] }])
    })

    it('merge marks that share a collection', async () => {
      await library.setMark([WARFRAME], 'keep')
      await library.setMark([ORI], 'completed')
      const rules: SyncRules = {
        ...DEFAULT_SYNC_RULES,
        keep: { visibility: 'unchanged', collection: 'Mine' },
        completed: { visibility: 'unchanged', collection: 'Mine' },
      }

      const result = await plan({ hidden: [], collections: [] }, rules)

      expect(result.collections).toEqual([{ name: 'Mine', existingId: null, add: [{ appId: WARFRAME, name: 'Warframe' }, { appId: ORI, name: 'Ori and the Will of the Wisps' }] }])
    })

    it('are stored, validated and reset by the service', async () => {
      const sync = createSteamSyncService({ bridge, library, storage })
      await expect(sync.getRules()).resolves.toEqual(DEFAULT_SYNC_RULES)

      const saved = await sync.saveRules({ ...DEFAULT_SYNC_RULES, keep: { visibility: 'unchanged', collection: '  Keepers  ' } })
      expect(saved.keep.collection).toBe('Keepers')
      await expect(sync.getRules()).resolves.toEqual(saved)

      await library.setMark([WARFRAME], 'keep')
      expect((await sync.preview()).plan.collections.map((c) => c.name)).toEqual(['Keepers'])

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

  describe('service', () => {
    it('previews against the client state and applies exactly the plan', async () => {
      await library.setMark([ORI], 'junk')
      await library.setMark([PORTAL], 'play-next')
      bridge.hidden.add(PORTAL)
      const sync = createSteamSyncService({ bridge, library, storage })

      const { plan: previewed, changes } = await sync.preview()
      expect(changes).toBe(3)
      // The preview only reads.
      expect(bridge.calls).toEqual(['readState'])

      const result = await sync.apply(previewed)
      expect(result).toEqual({ applied: 3, failures: [] })
      expect(bridge.calls.slice(1)).toEqual([
        `setHidden(${ORI}, true)`,
        `setHidden(${PORTAL}, false)`,
        `addToCollection(Play next, ${PORTAL})`,
        'readState',
      ])
      expect([...bridge.hidden]).toEqual([ORI])

      // Applying again changes nothing.
      expect((await sync.preview()).changes).toBe(0)
    })

    it('reports changes Steam silently dropped', async () => {
      await library.setMark([ORI, PORTAL], 'junk')
      bridge.ignore.add(PORTAL)
      const sync = createSteamSyncService({ bridge, library, storage })

      const result = await sync.apply((await sync.preview()).plan)

      expect(result.applied).toBe(1)
      expect(result.failures).toEqual([{ game: { appId: PORTAL, name: 'Portal' }, change: 'hide' }])
    })

    it('needs a loaded library before it can preview', async () => {
      const sync = createSteamSyncService({ bridge, library: { getLibrary: () => Promise.resolve(null) }, storage })
      await expect(sync.preview()).rejects.toBeInstanceOf(NoProfileError)
    })
  })
})
