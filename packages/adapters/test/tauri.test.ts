import { createLibraryService, createSteamWebApi, type HttpResponse } from '@backlog-exorcist/core'
import { describe, expect, it } from 'vitest'
import {
  createTauriApiKeyStore,
  createTauriSteamClientBridge,
  createTauriSteamHttpClient,
  createTauriStorage,
  openInSteam,
  type Invoke,
} from '../src/tauri/index.ts'

/** What kv_get answers: the value's bytes, empty for none. */
const bytes = (value: string | undefined): ArrayBuffer => new TextEncoder().encode(value ?? '').buffer

function fakeInvoke(handlers: Record<string, (args: Record<string, unknown>) => unknown>) {
  const calls: { command: string; args: Record<string, unknown> }[] = []
  const invoke: Invoke = (command, args = {}) => {
    calls.push({ command, args })
    const handler = handlers[command]
    if (!handler) return Promise.reject(new Error(`unknown command ${command}`))
    return Promise.resolve(handler(args) as never)
  }
  return { invoke, calls }
}

describe('tauri adapters', () => {
  it('maps storage calls to kv_* commands', async () => {
    const files = new Map<string, string>()
    const { invoke } = fakeInvoke({
      kv_get: ({ key }) => bytes(files.get(key as string)),
      kv_set: ({ key, value }) => (files.set(key as string, value as string), null),
      kv_delete: ({ key }) => (files.delete(key as string), null),
    })
    const storage = createTauriStorage(invoke)
    await storage.set('a', '1')
    await expect(storage.get('a')).resolves.toBe('1')
    await storage.delete('a')
    await expect(storage.get('a')).resolves.toBeNull()
  })

  it('sends Steam requests through steam_get without a key in the URL', async () => {
    const response: HttpResponse = { status: 200, body: { response: { steamid: '76561198000000001', success: 1 } } }
    const { invoke, calls } = fakeInvoke({ steam_get: () => response })
    const api = createSteamWebApi({ http: createTauriSteamHttpClient(invoke), apiKey: 'transport' })

    await expect(api.resolveVanityUrl('someone')).resolves.toBe('76561198000000001')
    const url = new URL(calls[0]?.args['url'] as string)
    expect(url.hostname).toBe('api.steampowered.com')
    expect(url.searchParams.has('key')).toBe(false)
  })

  it('works end to end with the library service', async () => {
    const files = new Map<string, string>()
    const { invoke } = fakeInvoke({
      kv_get: ({ key }) => bytes(files.get(key as string)),
      kv_set: ({ key, value }) => (files.set(key as string, value as string), null),
      kv_delete: () => null,
      steam_get: () => ({ status: 200, body: { response: { games: [{ appid: 400, name: 'Portal', playtime_forever: 0 }] } } }),
    })
    const service = createLibraryService({
      api: createSteamWebApi({ http: createTauriSteamHttpClient(invoke), apiKey: 'transport' }),
      storage: createTauriStorage(invoke),
    })
    await service.connectProfile('76561198000000001')
    await service.refresh()
    const view = await service.getLibrary()
    expect(view?.summary.total).toBe(1)
  })

  it('exposes the API key as write-only commands', async () => {
    let stored: string | null = null
    const { invoke } = fakeInvoke({
      api_key_status: () => stored !== null,
      api_key_set: ({ key }) => ((stored = key as string), null),
      api_key_delete: () => ((stored = null), null),
    })
    const keys = createTauriApiKeyStore(invoke)
    await expect(keys.has()).resolves.toBe(false)
    await keys.set('abc')
    await expect(keys.has()).resolves.toBe(true)
    await keys.remove()
    await expect(keys.has()).resolves.toBe(false)
    expect(Object.keys(keys)).not.toContain('get')
  })

  it('opens games in Steam by numeric app ID only', async () => {
    const { invoke, calls } = fakeInvoke({ open_in_steam: () => null })
    await openInSteam(230410, invoke)
    expect(calls).toEqual([{ command: 'open_in_steam', args: { appId: 230410 } }])
    await expect(openInSteam(0, invoke)).rejects.toThrow('Not a Steam app ID')
    await expect(openInSteam(1.5, invoke)).rejects.toThrow('Not a Steam app ID')
    expect(calls).toHaveLength(1)
  })

  it('maps the Steam client bridge to steam_client_* commands with plain data', async () => {
    const { invoke, calls } = fakeInvoke({
      steam_client_status: () => ({ kind: 'ready' }),
      steam_client_state: () => ({ hidden: [400], collections: [], apps: [] }),
      steam_client_set_hidden: () => null,
      steam_client_add_to_collection: () => null,
      steam_client_remove_from_collection: () => null,
      steam_client_restart: () => null,
      steam_client_create_collection: () => null,
      steam_client_rename_collection: () => null,
      steam_client_delete_collection: () => null,
    })
    const bridge = createTauriSteamClientBridge(invoke)

    await expect(bridge.status()).resolves.toEqual({ kind: 'ready' })
    await expect(bridge.readState([4731550])).resolves.toEqual({ hidden: [400], collections: [], apps: [] })
    expect(calls[1]).toEqual({ command: 'steam_client_state', args: { extraAppIds: [4731550] } })
    await expect(bridge.setHidden([400, 220], true)).resolves.toBeUndefined()
    await expect(bridge.addToCollection('Play next', [400])).resolves.toBeUndefined()
    await expect(bridge.removeFromCollection('Coop', [220])).resolves.toBeUndefined()
    await expect(bridge.restart(true)).resolves.toBeUndefined()
    await expect(bridge.createCollection('Coop')).resolves.toBeUndefined()
    await expect(bridge.renameCollection('uc-abc', 'Co-op')).resolves.toBeUndefined()
    await expect(bridge.deleteCollection('uc-abc')).resolves.toBeUndefined()
    expect(calls.slice(2)).toEqual([
      { command: 'steam_client_set_hidden', args: { appIds: [400, 220], hidden: true } },
      { command: 'steam_client_add_to_collection', args: { name: 'Play next', appIds: [400] } },
      { command: 'steam_client_remove_from_collection', args: { name: 'Coop', appIds: [220] } },
      { command: 'steam_client_restart', args: { debug: true } },
      { command: 'steam_client_create_collection', args: { name: 'Coop' } },
      { command: 'steam_client_rename_collection', args: { id: 'uc-abc', name: 'Co-op' } },
      { command: 'steam_client_delete_collection', args: { id: 'uc-abc' } },
    ])
  })
})
