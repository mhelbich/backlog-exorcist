import {
  createTauriApiKeyStore,
  createTauriBackupFiles,
  createTauriSteamClientBridge,
  createTauriSteamHttpClient,
  createTauriStorage,
  openDataFolder,
  openInSteam,
} from '@backlog-exorcist/adapters/tauri'
import { createActivityLog, createLibraryService, createSteamSyncService, createSteamWebApi, SteamApiError } from '@backlog-exorcist/core'
import { backupsFor } from './backups'
import { isTauri } from '@tauri-apps/api/core'
import { openUrl } from '@tauri-apps/plugin-opener'

declare const __BX_DEMO__: boolean
declare const __BX_VERSION__: string

/** The app version (apps/desktop/package.json, ADR 0021), for the About page. */
export const appVersion = __BX_VERSION__

/** A made-up library instead of Steam (`BX_DEMO=1`, demo/services.ts), for screenshots and trying the UI in a browser. */
export const demoMode = __BX_DEMO__

/**
 * Whether the services work: in the desktop app, or in demo mode. False when the Nuxt dev server
 * is opened in a normal browser: there is no Rust side then.
 */
export const inDesktopApp = demoMode || isTauri()

function createTauriServices() {
  const storage = createTauriStorage()
  /** The running Steam client, through Rust (ADR 0004). Reads need Steam in debug mode. */
  const steamClient = createTauriSteamClientBridge()
  /** What the app did and when, for the Activity page and bug reports. */
  const activity = createActivityLog({ storage })
  /** The key is added on the Rust side; JS never sees it (ADR 0007). */
  const library = createLibraryService({
    api: createSteamWebApi({ http: createTauriSteamHttpClient(), apiKey: 'transport' }),
    storage,
    bridge: steamClient,
    activity,
  })
  return {
    library,
    activity,
    /** Pending changes to Steam's organization (ADR 0012), applied through Rust (ADR 0004): queue, review, apply. */
    steamSync: createSteamSyncService({ bridge: steamClient, library, storage, activity }),
    apiKeyStore: createTauriApiKeyStore(),
    /** Opens the game's page in the Steam client (steam:// URL built on the Rust side). */
    openGameInSteam: (appId: number) => openInSteam(appId),
    /** The app's data folder in the file manager (path chosen on the Rust side). */
    openDataFolder: () => openDataFolder(),
    backup: backupsFor(storage, createTauriBackupFiles(), appVersion),
  }
}

const services = demoMode ? await (await import('~~/demo/services')).createDemoServices() : createTauriServices()

export const { library, steamSync, activity: activityLog, apiKeyStore, openGameInSteam, openDataFolder: openAppDataFolder, backup } = services

/** Opens an http(s) link in the default browser; in a plain browser (demo), in a new tab. */
export function openExternal(url: string): void {
  if (isTauri()) void openUrl(url)
  else window.open(url, '_blank', 'noopener')
}

/** Rust commands reject with plain strings; core throws Errors. */
export function errorMessage(error: unknown): string {
  if (error instanceof SteamApiError && error.kind === 'unauthorized') {
    return 'Steam rejected the request: no API key is saved, or the key is wrong. Check Settings.'
  }
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return 'Something went wrong.'
}
