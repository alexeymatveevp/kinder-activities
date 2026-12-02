// The filter on top of the Places list. Pure logic, tested in
// placeFilters.test.js. One of three choices is selected at a time, and each
// place belongs to exactly one of them.

// A place is "near" when the drive takes at most this many minutes.
export const NEAR_MINUTES = 30

// Near and distant are decided by the drive alone. A place whose drive time is
// not known counts as near, so that it does not vanish from the list.
export function isDistant(place) {
  return place.drivingMinutes != null && place.drivingMinutes > NEAR_MINUTES
}

// 'near' | 'distant' | 'visited'.
export const DEFAULT_PLACE_FILTER = 'near'

// Which choice a place falls under. A visited place is only in "visited",
// however far it is; the other two hold places not visited yet.
export function placeGroup(place) {
  if (place.visited) return 'visited'
  return isDistant(place) ? 'distant' : 'near'
}

export function passesPlaceFilter(place, filter) {
  return placeGroup(place) === filter
}

// The numbers on the three choices.
export function placeFilterCounts(places) {
  const counts = { near: 0, distant: 0, visited: 0 }
  for (const place of places) counts[placeGroup(place)]++
  return counts
}
