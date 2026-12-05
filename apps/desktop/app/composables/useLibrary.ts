import type { LibraryView, Mark, SteamId64 } from '@backlog-exorcist/core'
import { errorMessage, inDesktopApp, library } from '~/lib/services'

// Module-level state: this is a client-only SPA, so one shared instance is fine.
const view = ref<LibraryView | null>(null)
const steamId = ref<SteamId64 | null>(null)
const loading = ref(false)
const refreshing = ref(false)
const readingSteam = ref(false)
const error = ref<string | null>(null)

async function run(flag: Ref<boolean>, task: () => Promise<void>): Promise<boolean> {
  flag.value = true
  error.value = null
  try {
    await task()
    return true
  } catch (e) {
    error.value = errorMessage(e)
    return false
  } finally {
    flag.value = false
  }
}

async function load(): Promise<void> {
  if (!inDesktopApp) return
  await run(loading, async () => {
    const [id, current] = await Promise.all([library.getSteamId(), library.getLibrary()])
    steamId.value = id
    view.value = current
  })
}

export function useLibrary() {
  return {
    view: readonly(view),
    steamId: readonly(steamId),
    loading: readonly(loading),
    refreshing: readonly(refreshing),
    readingSteam: readonly(readingSteam),
    error,
    load,

    /** Fetch from Steam, then reload the local view. */
    refresh: () =>
      run(refreshing, async () => {
        await library.refresh()
        view.value = await library.getLibrary()
      }),

    /** Read apps, hidden status and collections from the Steam client (needs debug mode). Read only. */
    readFromSteam: () =>
      run(readingSteam, async () => {
        await library.readFromSteam()
        view.value = await library.getLibrary()
      }),

    connectProfile: (input: string) =>
      run(loading, async () => {
        steamId.value = await library.connectProfile(input)
      }),

    setMark: (appIds: readonly number[], mark: Mark | null) =>
      run(loading, async () => {
        await library.setMark(appIds, mark)
        view.value = await library.getLibrary()
      }),
  }
}
