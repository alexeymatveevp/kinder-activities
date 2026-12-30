// The "Copy address" button on a place card: what it copies, and how.

export const GOOGLE_MAPS_URL = 'https://www.google.com/maps'

// The address, or the name of a place that has no address.
export function addressToCopy(place) {
  return (place.address || '').trim() || (place.shortName || '').trim()
}

// Copies at once, inside the click. The usual navigator.clipboard finishes
// later, and by then the Google Maps tab has the focus, so the browser refuses
// the copy; waiting for it before opening the tab gets the tab blocked as a
// pop-up. Returns whether the text was copied.
export function copyNow(text) {
  const active = document.activeElement
  const area = document.createElement('textarea')
  area.value = text
  area.readOnly = true
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'
  document.body.appendChild(area)
  area.focus({ preventScroll: true })
  area.setSelectionRange(0, text.length)
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
    active?.focus?.({ preventScroll: true })
  }
}
