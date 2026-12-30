import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SORT, isAscending, pressSort, sortPlaces } from './placeSort.js'

const places = [
  { id: 1, shortName: 'Zoo', drivingMinutes: 25, category: 'Зоопарк', userRating: 3, lastUpdated: '2026-12-01' },
  { id: 2, shortName: 'ägyptisches Museum', category: 'Музеи', lastUpdated: '2026-12-20' },
  { id: 3, shortName: 'Bad', drivingMinutes: 0, category: 'Плавание', userRating: 5, lastUpdated: '2026-12-10' },
  { id: 4, shortName: 'Alm', drivingMinutes: 90, userRating: 5 },
  { id: 5, shortName: 'Burg', category: 'Музеи', lastUpdated: '2026-12-10' },
]
const order = (...presses) =>
  sortPlaces(places, presses.reduce(pressSort, DEFAULT_SORT)).map(p => p.id)

test('by default the most recently touched come first', () => {
  assert.deepEqual(order(), [2, 3, 5, 1, 4])
})

test('distance: nearest first, unknown last either way', () => {
  assert.deepEqual(order('distance'), [3, 1, 4, 2, 5])
  assert.deepEqual(order('distance', 'distance'), [4, 1, 3, 2, 5])
})

test('name: alphabetical, with umlauts and case in their place', () => {
  assert.deepEqual(order('name'), [2, 4, 3, 5, 1])
  assert.deepEqual(order('name', 'name'), [1, 5, 3, 4, 2])
})

test('category: by category, then by name; none counts as "Другое", at the end', () => {
  assert.deepEqual(order('category'), [1, 2, 5, 3, 4])
})

test('stars: most first, equal by name, unrated last either way', () => {
  assert.deepEqual(order('stars'), [4, 3, 1, 2, 5])
  assert.deepEqual(order('stars', 'stars'), [1, 4, 3, 2, 5])
})

test('another order starts in its usual direction', () => {
  assert.deepEqual(['distance', 'distance', 'stars'].reduce(pressSort, DEFAULT_SORT), { by: 'stars', flipped: false })
  assert.equal(isAscending({ by: 'distance', flipped: false }), true)
  assert.equal(isAscending({ by: 'stars', flipped: false }), false)
})

test('the given list is not changed', () => {
  order('name')
  assert.deepEqual(places.map(p => p.id), [1, 2, 3, 4, 5])
})
