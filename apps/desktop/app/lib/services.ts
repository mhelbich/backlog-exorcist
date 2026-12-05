import {
  createTauriApiKeyStore,
  createTauriSteamHttpClient,
  createTauriStorage,
} from '@backlog-exorcist/adapters/tauri'
import { createLibraryService, createSteamWebApi, SteamApiError } from '@backlog-exorcist/core'
import { isTauri } from '@tauri-apps/api/core'

/** False when the Nuxt dev server is opened in a normal browser: there is no Rust side then. */
export const inDesktopApp = isTauri()

/** The key is added on the Rust side; JS never sees it (ADR 0007). */
export const library = createLibraryService({
  api: createSteamWebApi({ http: createTauriSteamHttpClient(), apiKey: 'transport' }),
  storage: createTauriStorage(),
})

export const apiKeyStore = createTauriApiKeyStore()

/** Rust commands reject with plain strings; core throws Errors. */
export function errorMessage(error: unknown): string {
  if (error instanceof SteamApiError && error.kind === 'unauthorized') {
    return 'Steam rejected the request: no API key is saved, or the key is wrong. Check Settings.'
  }
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Something went wrong.'
}
