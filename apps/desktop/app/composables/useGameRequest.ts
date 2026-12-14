/**
 * Asks the library to open a game's details, from anywhere (the search): the library page opens
 * the game once it's shown, then clears the request.
 */
const requested = ref<number | null>(null)

export function useGameRequest() {
  // Taken during setup: composables can't be called from inside later callbacks.
  const route = useRoute()
  return {
    requested: readonly(requested),
    /** Goes to the library and opens this game's details. */
    async openGame(appId: number): Promise<void> {
      requested.value = appId
      if (route.path !== '/') await navigateTo('/')
    },
    clear: () => (requested.value = null),
  }
}
