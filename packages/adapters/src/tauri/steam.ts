import type { HttpClient, HttpResponse } from '@backlog-exorcist/core'
import { defaultInvoke, type Invoke } from './invoke.ts'

/**
 * HttpClient for Steam Web API requests only. The Rust side checks the host and adds the
 * API key from the OS keychain, so JS never sees the key (ADR 0007).
 * Use with `createSteamWebApi({ http, apiKey: 'transport' })`.
 */
export function createTauriSteamHttpClient(invoke: Invoke = defaultInvoke): HttpClient {
  return {
    get: (url) => invoke<HttpResponse>('steam_get', { url }),
  }
}

/** Write-only access to the stored key: JS can save, remove and check it, never read it back. */
export function createTauriApiKeyStore(invoke: Invoke = defaultInvoke) {
  return {
    has: () => invoke<boolean>('api_key_status'),
    set: (key: string) => invoke<null>('api_key_set', { key }).then(() => undefined),
    remove: () => invoke<null>('api_key_delete').then(() => undefined),
  }
}

export type TauriApiKeyStore = ReturnType<typeof createTauriApiKeyStore>

/** Opens the game's page in the local Steam client. Rust builds the steam:// URL from the app ID. */
export function openInSteam(appId: number, invoke: Invoke = defaultInvoke): Promise<void> {
  if (!Number.isInteger(appId) || appId <= 0) return Promise.reject(new Error(`Not a Steam app ID: ${appId}`))
  return invoke<null>('open_in_steam', { appId }).then(() => undefined)
}

/** Opens the app's own data folder in the file manager. Rust picks the path; JS can't name one. */
export function openDataFolder(invoke: Invoke = defaultInvoke): Promise<void> {
  return invoke<null>('open_data_folder').then(() => undefined)
}
