import { beforeEach, describe, expect, it } from 'vitest'
import {
  acquisitionOf,
  APP_TYPE,
  createLibraryService,
  createSteamWebApi,
  reviveOwnershipRecord,
  type Clock,
  type LibraryService,
} from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage } from '../src/testing/fakes.ts'
import { ownedGamesResponse, TEST_KEY, TEST_STEAM_ID } from './fixtures/steam.ts'

const checkedAt = new Date('2026-12-08T00:00:00Z')
const of = (flags: number | null, freeApp = false) => acquisitionOf({ flags, freeApp, checkedAt })

describe('acquisitionOf', () => {
  // Flag values as the client reported them on 2026-12-08.
  it('tells paid, claimed, free to play and Family Sharing apart', () => {
    expect(of(0x801)).toBe('paid')
    expect(of(0x881)).toBe('paid') // a retail key
    expect(of(0x801, true)).toBe('paid') // bought before it went free to play
    expect(of(0x803)).toBe('claimed')
    expect(of(2051, true)).toBe('free-to-play')
    expect(of(33)).toBe('family')
    expect(of(0x41)).toBe('other') // a free weekend
    expect(of(0)).toBe('other')
    expect(of(null)).toBeNull()
    expect(acquisitionOf(undefined)).toBeNull()
  })

  it('drops broken stored records', () => {
    expect(reviveOwnershipRecord({ flags: 33, freeApp: false, checkedAt: '2026-12-08T00:00:00.000Z' })).toEqual({ flags: 33, freeApp: false, checkedAt })
    expect(reviveOwnershipRecord({ flags: -1, checkedAt: '2026-12-08T00:00:00.000Z' })).toBeNull()
    expect(reviveOwnershipRecord({ flags: 1, checkedAt: 'nope' })).toBeNull()
  })
})

describe('syncOwnership', () => {
  let now: Date
  const clock: Clock = { now: () => now }
  let bridge: FakeSteamClientBridge
  let library: LibraryService
  const acquisition = async (appId: number) => (await library.getLibrary())?.entries.find((e) => e.game.appId === appId)?.acquisition

  beforeEach(async () => {
    now = new Date('2026-12-08T12:00:00Z')
    const http = new FakeHttpClient().on((url) => (url.pathname === '/IPlayerService/GetOwnedGames/v1/' ? { status: 200, body: ownedGamesResponse } : undefined))
    bridge = new FakeSteamClientBridge()
    bridge.apps = [
      { appId: 1942280, name: 'Brotato', appType: APP_TYPE.game, parentAppId: null, inLibrary: true, playtimeMinutes: 0, lastPlayedAt: null, purchasedAt: null, reviewPercent: null, metacriticScore: null, sizeOnDisk: null, ownerAccountId: 5 },
    ]
    bridge.ownershipFlags.set(230410, { flags: 2051, freeApp: true })
    bridge.ownershipFlags.set(400, { flags: 0x801, freeApp: false })
    bridge.ownershipFlags.set(1942280, { flags: 33, freeApp: false })
    library = createLibraryService({ api: createSteamWebApi({ http, apiKey: () => Promise.resolve(TEST_KEY) }), storage: new MemoryStorage(), clock, bridge })
    await library.connectProfile(TEST_STEAM_ID)
    await library.refresh()
    await library.readFromSteam()
  })

  it('checks every library app once, including those only the client lists', async () => {
    // Family Sharing shows before the flags are checked.
    expect(await acquisition(1942280)).toBe('family')
    expect(await acquisition(400)).toBeNull()

    const result = await library.syncOwnership()
    expect(result.error).toBeNull()
    expect(result.checked).toBe(result.due)
    expect(await acquisition(400)).toBe('paid')
    expect(await acquisition(230410)).toBe('free-to-play')
    expect(await acquisition(1942280)).toBe('family')

    bridge.calls.length = 0
    await expect(library.syncOwnership()).resolves.toEqual({ due: 0, checked: 0, error: null })
    expect(bridge.calls).toEqual([])
  })

  it('waits for debug mode without an error, and checks again after a month', async () => {
    bridge.statusValue = { kind: 'unavailable' }
    const skipped = await library.syncOwnership()
    expect(skipped.checked).toBe(0)
    expect(skipped.error).toBeNull()

    bridge.statusValue = { kind: 'ready' }
    await library.syncOwnership()
    now = new Date(now.getTime() + 31 * 86_400_000)
    expect((await library.syncOwnership()).checked).toBeGreaterThan(0)
  })
})
