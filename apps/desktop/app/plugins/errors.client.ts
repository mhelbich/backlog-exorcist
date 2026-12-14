import { activityLog, errorMessage, inDesktopApp } from '~/lib/services'

/**
 * Errors nothing else caught (a broken component, a rejected promise nobody awaited): recorded in
 * the activity and shown as a toast that leads to the bug report, instead of a silently empty view.
 * The same message within a few seconds is shown once.
 */
export default defineNuxtPlugin((nuxtApp) => {
  const toast = useToast()
  let last = { message: '', at: 0 }

  function report(error: unknown) {
    const message = errorMessage(error)
    const now = Date.now()
    if (message === last.message && now - last.at < 5000) return
    last = { message, at: now }
    if (inDesktopApp) void activityLog.record({ kind: 'error', area: 'interface', message })
    toast.add({
      title: 'Something went wrong',
      description: message,
      color: 'error',
      icon: 'i-lucide-triangle-alert',
      actions: [{ label: 'Copy for a bug report', color: 'neutral', variant: 'outline', onClick: () => void navigateTo('/activity?report') }],
    })
  }

  nuxtApp.hook('vue:error', report)
  nuxtApp.hook('app:error', report)
  window.addEventListener('unhandledrejection', (event) => {
    report(event.reason)
  })
})
