// Shows a newly deployed version without a manual reload.
//
// The service worker answers from its cache, so after a deploy an open page
// (or an app left open on the phone) would keep running the old version. Each
// time the page comes to the front it asks for a new version. When one has been
// installed the page reloads: at once if you have only just opened it, else the
// next time it goes to the background. Never while something is being typed or
// a dialog is open. The timing rule is tested in reloadOnUpdate.test.js.

// How long after opening the page a reload is still unsurprising.
export const JUST_OPENED_MS = 15_000

export function canReload({ busy, visible, shownForMs }) {
  if (busy) return false
  return !visible || shownForMs <= JUST_OPENED_MS
}

export function reloadOnUpdate(popupSelector) {
  const worker = navigator.serviceWorker
  if (!worker) return

  // The first worker ever taking over the page is not an update.
  let hadWorker = !!worker.controller
  let updated = false
  let shownAt = Date.now()

  const isBusy = () => !!document.querySelector(popupSelector)
    || [...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), textarea')].some(field => field.value)
    || !!document.activeElement?.matches('input, textarea')

  const reloadIfPossible = () => {
    const visible = document.visibilityState === 'visible'
    if (updated && canReload({ busy: isBusy(), visible, shownForMs: Date.now() - shownAt })) {
      updated = false
      window.location.reload()
    }
  }

  worker.addEventListener('controllerchange', () => {
    if (hadWorker) updated = true
    hadWorker = true
    reloadIfPossible()
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      shownAt = Date.now()
      // Offline, or the server is restarting: the next time will do.
      worker.getRegistration().then(registration => registration?.update()).catch(() => {})
    }
    reloadIfPossible()
  })
}
