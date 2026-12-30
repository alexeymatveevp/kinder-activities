// The order of the Places list. Pure logic, tested in placeSort.test.js.
import { compareCategories } from './categories.js'
import { categoryOf } from './placeFilters.js'

const byName = (a, b) =>
  (a.shortName || '').localeCompare(b.shortName || '', 'de', { sensitivity: 'base', numeric: true })

// What each order compares; `reversed` marks those that start from the highest
// value. Distance is the drive alone: the time by public transport is a rough
// estimate that grows with the drive, so an average would give the same order.
const ORDERS = {
  // lastUpdated is an ISO date (YYYY-MM-DD), so text order is date order.
  recent: { value: (p) => p.lastUpdated || null, reversed: true },
  distance: { value: (p) => p.drivingMinutes ?? null },
  name: { value: (p) => p.shortName || null, compare: byName },
  category: { value: categoryOf, compare: (a, b) => compareCategories(categoryOf(a), categoryOf(b)) },
  stars: { value: (p) => p.userRating || null, reversed: true },
}

// Most recently touched first.
export const DEFAULT_SORT = { by: 'recent', flipped: false }

// Pressing another order selects it; pressing the selected one turns it round.
export function pressSort(sort, by) {
  return { by, flipped: sort.by === by ? !sort.flipped : false }
}

// Whether the list runs from the lowest value (nearest, A, one star) up.
export const isAscending = (sort) => !!ORDERS[sort.by].reversed === sort.flipped

// A sorted copy. Places without a value (no drive time, no stars) come last
// whichever way the order runs, and equal ones go by name. Equal dates keep
// the order they came in.
export function sortPlaces(places, sort) {
  const { value, compare } = ORDERS[sort.by]
  const sign = isAscending(sort) ? 1 : -1
  return [...places].sort((a, b) => {
    const x = value(a)
    const y = value(b)
    if (x == null || y == null) {
      if (x != null) return -1
      if (y != null) return 1
    } else {
      const order = compare ? compare(a, b) : x < y ? -1 : x > y ? 1 : 0
      if (order) return sign * order
    }
    return sort.by === 'recent' ? 0 : byName(a, b)
  })
}
