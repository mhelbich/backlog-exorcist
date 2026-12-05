import {
  createTauriApiKeyStore,
  createTauriSteamClientBridge,
  createTauriSteamHttpClient,
  createTauriStorage,
  openInSteam,
} from '@backlog-exorcist/adapters/tauri'
import { createLibraryService, createSteamSyncService, createSteamWebApi, SteamApiError } from '@backlog-exorcist/core'
import { isTauri } from '@tauri-apps/api/core'

/** False when the Nuxt dev server is opened in a normal browser: there is no Rust side then. */
export const inDesktopApp = isTauri()

const storage = createTauriStorage()
/** The running Steam client, through Rust (ADR 0004). Reads need Steam in debug mode. */
const steamClient = createTauriSteamClientBridge()

/** The key is added on the Rust side; JS never sees it (ADR 0007). */
export const library = createLibraryService({
  api: createSteamWebApi({ http: createTauriSteamHttpClient(), apiKey: 'transport' }),
  storage,
  bridge: steamClient,
})

export const apiKeyStore = createTauriApiKeyStore()

/** Pending changes to Steam's organization (ADR 0012), applied through Rust (ADR 0004): queue, review, apply. */
export const steamSync = createSteamSyncService({ bridge: steamClient, library, storage })

/** Opens the game's page in the Steam client (steam:// URL built on the Rust side). */
export const openGameInSteam = (appId: number) => openInSteam(appId)

/** Rust commands reject with plain strings; core throws Errors. */
export function errorMessage(error: unknown): string {
  if (error instanceof SteamApiError && error.kind === 'unauthorized') {
    return 'Steam rejected the request: no API key is saved, or the key is wrong. Check Settings.'
  }
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Something went wrong.'
}
