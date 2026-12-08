import { beforeEach, describe, expect, it } from 'vitest'
import { createLibraryService, createSteamWebApi, reviveLogoRecord, toGameLogo, type Clock, type ClientAppLogo, type LibraryService } from '../src/index.ts'
import { FakeHttpClient, FakeSteamClientBridge, MemoryStorage } from '../src/testing/fakes.ts'

const WARFRAME = 230410
const BROTATO = 1942280
const HASH = '227554ea6cf8c2e49c8530c103f60b69f73a20ac'
const DAY = 24 * 60 * 60 * 1000

const warframeLogo: ClientAppLogo = { file: `${HASH}/logo.png`, assetTime: 1790110460, pinned: 'BottomLeft', widthPct: 87, heightPct: 77 }

describe('toGameLogo', () => {
  it('builds the store CDN URL with the asset time and keeps the placement', () => {
    expect(toGameLogo(WARFRAME, warframeLogo)).toEqual({
      url: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/230410/${HASH}/logo.png?t=1790110460`,
      position: { pin: 'BottomLeft', widthPct: 87, heightPct: 77 },
    })
  })

  it('takes a plain file name and falls back to the default placement', () => {
    const logo = toGameLogo(BROTATO, { file: 'logo.png', assetTime: null, pinned: 'Sideways', widthPct: null, heightPct: -3 })
    expect(logo).toEqual({
      url: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/1942280/logo.png',
      position: { pin: 'BottomLeft', widthPct: 50, heightPct: 50 },
    })
  })

  it('refuses file names that could leave the app folder', () => {
    for (const file of ['../logo.png', 'a/logo.png', 'logo.png?x=1', 'https://evil.example/logo.png', `${HASH}/../logo.png`, 'logo.svg', '']) {
      expect(toGameLogo(WARFRAME, { ...warframeLogo, file }), file).toBeNull()
    }
  })

  it('drops stored records with a foreign URL', () => {
    const at = '2026-12-01T00:00:00.000Z'
    expect(reviveLogoRecord({ logo: { url: 'https://evil.example/logo.png', position: {} }, fetchedAt: at })).toBeNull()
    expect(reviveLogoRecord({ logo: null, fetchedAt: at })).toEqual({ logo: null, fetchedAt: new Date(at) })
  })
})

describe('getLogo', () => {
  let now: Date
  const clock: Clock = { now: () => now }
  let bridge: FakeSteamClientBridge
  let storage: MemoryStorage
  let library: LibraryService

  beforeEach(() => {
    now = new Date('2026-12-08T12:00:00Z')
    bridge = new FakeSteamClientBridge()
    bridge.logos.set(WARFRAME, warframeLogo)
    storage = new MemoryStorage()
    const api = createSteamWebApi({ http: new FakeHttpClient(), apiKey: 'transport' })
    library = createLibraryService({ api, storage, clock, bridge })
  })

  it('looks a logo up once and then uses the stored one, also without Steam', async () => {
    const logo = await library.getLogo(WARFRAME)
    expect(logo?.position.widthPct).toBe(87)
    bridge.statusValue = { kind: 'unavailable' }
    await expect(library.getLogo(WARFRAME)).resolves.toEqual(logo)
    expect(bridge.calls).toEqual([`appLogo(${WARFRAME})`])
  })

  it('remembers games without a logo and looks again after a month', async () => {
    await expect(library.getLogo(BROTATO)).resolves.toBeNull()
    await library.getLogo(BROTATO)
    expect(bridge.calls).toHaveLength(1)
    now = new Date(now.getTime() + 31 * DAY)
    bridge.logos.set(BROTATO, { file: 'logo.png', assetTime: null, pinned: null, widthPct: null, heightPct: null })
    await expect(library.getLogo(BROTATO)).resolves.not.toBeNull()
  })

  it("stores nothing when Steam can't be reached", async () => {
    bridge.statusValue = { kind: 'unavailable' }
    await expect(library.getLogo(WARFRAME)).resolves.toBeNull()
    bridge.statusValue = { kind: 'ready' }
    await expect(library.getLogo(WARFRAME)).resolves.not.toBeNull()
  })
})
