import type { LibraryView, Mark, SteamClientStatus, SteamId64 } from '@backlog-exorcist/core'
import { errorMessage, inDesktopApp, library, steamSync } from '~/lib/services'

/** What a Sync did besides the Web API fetch: the client's state, and whether it was read. */
export interface SyncOutcome {
  readonly steam: SteamClientStatus['kind']
  readonly steamRead: boolean
}

// Module-level state: this is a client-only SPA, so one shared instance is fine.
const view = ref<LibraryView | null>(null)
const steamId = ref<SteamId64 | null>(null)
const loading = ref(false)
const refreshing = ref(false)
const readingSteam = ref(false)
const error = ref<string | null>(null)
/** Store data being fetched in the background: apps done and due. Null when idle. */
const enriching = ref<{ done: number; total: number } | null>(null)
/** Why the last store data fetch stopped early; it's retried on the next load or refresh. */
const enrichError = ref<string | null>(null)
/** Achievement lists being fetched in the background: games done and due. Null when idle. */
const syncingAchievements = ref<{ done: number; total: number } | null>(null)
/** Why the last achievement fetch stopped early; it's retried on the next load or refresh. */
const achievementsError = ref<string | null>(null)
/** License flags being checked in the background: games done and due. Null when idle. */
const checkingOwnership = ref<{ done: number; total: number } | null>(null)
/** Why the last license check stopped early; it's retried on the next load or sync. */
const ownershipError = ref<string | null>(null)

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
  const ok = await run(loading, async () => {
    const [id, current] = await Promise.all([library.getSteamId(), library.getLibrary()])
    steamId.value = id
    view.value = current
  })
  if (ok) void background()
}

/**
 * Fetch store data (tags, reviews) for apps without it or with old data, in the background.
 * Cheap when nothing is due: no requests. Doesn't use `error`, which is for what the user started.
 */
async function enrich(): Promise<void> {
  if (!inDesktopApp || enriching.value !== null || view.value === null) return
  enriching.value = { done: 0, total: 0 }
  try {
    const result = await library.enrich({ onProgress: (done, total) => (enriching.value = { done, total }) })
    enrichError.value = result.error
    if (result.fetched > 0 || result.due > 0) view.value = await library.getLibrary()
  } catch (e) {
    enrichError.value = errorMessage(e)
  } finally {
    enriching.value = null
  }
}

/**
 * Achievement totals (at most daily) and lists for games played since the last fetch (ADR 0015),
 * in the background. Cheap when nothing is due.
 */
async function syncAchievements(): Promise<void> {
  if (!inDesktopApp || syncingAchievements.value !== null || view.value === null) return
  syncingAchievements.value = { done: 0, total: 0 }
  try {
    const result = await library.syncAchievements({ onProgress: (done, total) => (syncingAchievements.value = { done, total }) })
    achievementsError.value = result.error
    if (result.checked > 0 || result.fetched > 0) view.value = await library.getLibrary()
  } catch (e) {
    achievementsError.value = errorMessage(e)
  } finally {
    syncingAchievements.value = null
  }
}

/**
 * License flags (how each game was obtained) for games without them, through the Steam client in
 * the background. Does nothing unless Steam runs in debug mode; cheap when nothing is due.
 */
async function syncOwnership(): Promise<void> {
  if (!inDesktopApp || checkingOwnership.value !== null || view.value?.steamReadAt == null) return
  checkingOwnership.value = { done: 0, total: 0 }
  try {
    const result = await library.syncOwnership({ onProgress: (done, total) => (checkingOwnership.value = { done, total }) })
    ownershipError.value = result.error
    if (result.checked > 0) view.value = await library.getLibrary()
  } catch (e) {
    ownershipError.value = errorMessage(e)
  } finally {
    checkingOwnership.value = null
  }
}

/** Store data first (tags drive the multiplayer check, prices need the store country), then licenses and achievements. */
async function background(): Promise<void> {
  await enrich()
  await syncOwnership()
  await syncAchievements()
}

export function useLibrary() {
  return {
    view: readonly(view),
    steamId: readonly(steamId),
    loading: readonly(loading),
    refreshing: readonly(refreshing),
    readingSteam: readonly(readingSteam),
    enriching: readonly(enriching),
    enrichError: readonly(enrichError),
    syncingAchievements: readonly(syncingAchievements),
    achievementsError: readonly(achievementsError),
    checkingOwnership: readonly(checkingOwnership),
    ownershipError: readonly(ownershipError),
    error,
    load,

    /** Fetch from Steam, then reload the local view; store data for new games follows in the background. */
    refresh: async () => {
      const ok = await run(refreshing, async () => {
        await library.refresh()
        view.value = await library.getLibrary()
      })
      if (ok) void background()
      return ok
    },

    /**
     * One Sync: owned games and playtime from the Web API, then apps, hidden status and collections
     * from the Steam client when it runs in debug mode (skipped otherwise; read only). Store data and
     * achievements follow in the background. Null when the Web API fetch failed (see `error`).
     */
    sync: async (): Promise<SyncOutcome | null> => {
      const ok = await run(refreshing, async () => {
        await library.refresh()
        view.value = await library.getLibrary()
      })
      if (!ok) return null
      const steam = (await steamSync.status().catch(() => null))?.kind ?? 'unavailable'
      let steamRead = false
      if (steam === 'ready') {
        steamRead = await run(readingSteam, async () => {
          await library.readFromSteam()
          view.value = await library.getLibrary()
        })
      }
      // Apps only the client lists may be new: fetch their store data.
      void background()
      return { steam, steamRead }
    },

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
