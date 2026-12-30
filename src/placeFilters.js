import { OTHER, compareCategories } from './categories.js'

// The filters of the Places list. Pure logic, tested in placeFilters.test.js.
//
// On top of the list: how far a place is, and whether you have been there. At
// most one choice of each pair is on, and the two pairs combine ("near" and
// "not visited" together). Nothing on means all places. The category filter in
// the sidebar narrows the list further.

// A place is "near" when the drive takes at most this many minutes.
export const NEAR_MINUTES = 30

// Near and distant are decided by the drive alone. A place whose drive time is
// not known counts as near.
export function isDistant(place) {
  return place.drivingMinutes != null && place.drivingMinutes > NEAR_MINUTES
}

// Each choice, and the pair it belongs to.
const CHOICES = {
  near: { pair: 'distance', test: (place) => !isDistant(place) },
  distant: { pair: 'distance', test: isDistant },
  unvisited: { pair: 'visit', test: (place) => !place.visited },
  visited: { pair: 'visit', test: (place) => !!place.visited },
}

// No filter: every place.
export const ALL_PLACES = { distance: null, visit: null }

export const isAllPlaces = (filter) => !filter.distance && !filter.visit

export const isChoiceOn = (filter, id) => filter[CHOICES[id].pair] === id

// Pressing a choice turns it on in place of the other one of its pair;
// pressing it again turns it off.
export function toggleChoice(filter, id) {
  const { pair } = CHOICES[id]
  return { ...filter, [pair]: filter[pair] === id ? null : id }
}

export function passesPlaceFilter(place, filter) {
  return [filter.distance, filter.visit].every(id => !id || CHOICES[id].test(place))
}

// The number on each choice: how many places it shows together with the choice
// that is on in the other pair. `all` counts every place.
export function placeFilterCounts(places, filter) {
  const counts = { all: places.length }
  for (const [id, { pair }] of Object.entries(CHOICES)) {
    const chosen = { ...filter, [pair]: id }
    counts[id] = places.filter(place => passesPlaceFilter(place, chosen)).length
  }
  return counts
}

// A place without a category is listed as "Другое", as on its card.
export const categoryOf = (place) => place.category || OTHER

// 'all' or one category.
export function passesCategory(place, category) {
  return category === 'all' || categoryOf(place) === category
}

// The categories in use, by name, each with how many of `shown` are in it.
// `places` are all places, so a category stays in the sidebar when the other
// filters leave nothing in it.
export function categoryCounts(places, shown) {
  const counts = new Map()
  for (const category of places.map(categoryOf).sort(compareCategories)) counts.set(category, 0)
  for (const place of shown) counts.set(categoryOf(place), (counts.get(categoryOf(place)) || 0) + 1)
  return [...counts].map(([category, count]) => ({ category, count }))
}
