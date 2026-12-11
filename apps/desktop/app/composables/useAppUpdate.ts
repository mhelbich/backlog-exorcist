import { isTauri } from '@tauri-apps/api/core'
import { relaunch } from '@tauri-apps/plugin-process'
import { check, type Update } from '@tauri-apps/plugin-updater'
import { demoMode, errorMessage } from '~/lib/services'

/**
 * Updates from GitHub Releases (ADR 0022): checked once after the app starts, installed only when
 * the user asks. The plugin verifies the signature against the public key in tauri.conf.json.
 * Not in development or demo mode, and not in a browser.
 */
export type AppUpdateState =
  | { readonly kind: 'none' }
  | { readonly kind: 'available'; readonly version: string; readonly notes: string | null; readonly error: string | null }
  /** Downloading; percent is null until the size is known. Installing follows, then a restart. */
  | { readonly kind: 'installing'; readonly version: string; readonly percent: number | null }

const state = ref<AppUpdateState>({ kind: 'none' })
let update: Update | null = null
let checked = false

async function checkForUpdate(): Promise<void> {
  if (checked || demoMode || import.meta.dev || !isTauri()) return
  checked = true
  try {
    update = await check()
    if (update) state.value = { kind: 'available', version: update.version, notes: update.body?.trim() || null, error: null }
  } catch {
    // Offline, or no release yet: nothing to offer; the next start checks again.
  }
}

async function install(): Promise<void> {
  if (!update || state.value.kind !== 'available') return
  const { version, notes } = state.value
  state.value = { kind: 'installing', version, percent: null }
  let total = 0
  let received = 0
  try {
    await update.downloadAndInstall((event) => {
      if (event.event === 'Started') total = event.data.contentLength ?? 0
      else if (event.event === 'Progress') {
        received += event.data.chunkLength
        if (total > 0) state.value = { kind: 'installing', version, percent: Math.min(100, Math.round((received / total) * 100)) }
      }
    })
    // On Windows the installer closes the app itself; elsewhere it restarts here.
    await relaunch()
  } catch (e) {
    state.value = { kind: 'available', version, notes, error: errorMessage(e) }
  }
}

export function useAppUpdate() {
  return { state: readonly(state), checkForUpdate, install }
}
