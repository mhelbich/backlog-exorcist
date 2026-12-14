import { initServices } from '~/lib/services'

/** Connects the services (Tauri or the demo) before anything else runs; the app mounts after this. */
export default defineNuxtPlugin({
  name: 'services',
  enforce: 'pre',
  async setup() {
    await initServices()
  },
})
