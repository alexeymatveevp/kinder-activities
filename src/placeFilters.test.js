import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ALL_PLACES, NEAR_MINUTES, categoryCounts, isAllPlaces, isChoiceOn, isDistant,
  passesCategory, passesPlaceFilter, placeFilterCounts, toggleChoice,
} from './placeFilters.js'

const places = [
  { id: 1, drivingMinutes: 10, category: 'Зоопарк' },
  { id: 2 },
  { id: 3, drivingMinutes: 50, category: 'Зима' },
  { id: 4, drivingMinutes: 10, visited: true, category: 'Зоопарк' },
  { id: 5, drivingMinutes: 50, visited: true, category: 'Музеи' },
]
const shown = (filter) => places.filter(p => passesPlaceFilter(p, filter)).map(p => p.id)
const press = (...ids) => ids.reduce(toggleChoice, ALL_PLACES)

test('thirty minutes is near, more is distant, unknown is near', () => {
  assert.equal(isDistant({ drivingMinutes: NEAR_MINUTES }), false)
  assert.equal(isDistant({ drivingMinutes: NEAR_MINUTES + 1 }), true)
  assert.equal(isDistant({ drivingMinutes: 0 }), false)
  assert.equal(isDistant({}), false)
  assert.equal(isDistant({ drivingMinutes: null }), false)
})

test('no filter shows every place, visited or not', () => {
  assert.equal(isAllPlaces(ALL_PLACES), true)
  assert.deepEqual(shown(ALL_PLACES), [1, 2, 3, 4, 5])
})

test('each choice alone', () => {
  assert.deepEqual(shown(press('near')), [1, 2, 4])
  assert.deepEqual(shown(press('distant')), [3, 5])
  assert.deepEqual(shown(press('unvisited')), [1, 2, 3])
  assert.deepEqual(shown(press('visited')), [4, 5])
})

test('a distance and a visited choice combine', () => {
  assert.deepEqual(shown(press('near', 'unvisited')), [1, 2])
  assert.deepEqual(shown(press('visited', 'distant')), [5])
})

test('a choice replaces the other one of its pair, and a second press turns it off', () => {
  const filter = press('near', 'unvisited', 'distant')
  assert.equal(isChoiceOn(filter, 'near'), false)
  assert.equal(isChoiceOn(filter, 'distant'), true)
  assert.equal(isChoiceOn(filter, 'unvisited'), true)
  assert.equal(isAllPlaces(press('near', 'near')), true)
})

test('each number is what pressing that choice would show', () => {
  assert.deepEqual(placeFilterCounts(places, ALL_PLACES), { all: 5, near: 3, distant: 2, unvisited: 3, visited: 2 })
  assert.deepEqual(placeFilterCounts(places, press('near')), { all: 5, near: 3, distant: 2, unvisited: 2, visited: 1 })
})

test('the category filter, with "Другое" for a place without one', () => {
  assert.equal(passesCategory(places[0], 'all'), true)
  assert.equal(passesCategory(places[0], 'Зоопарк'), true)
  assert.equal(passesCategory(places[0], 'Зима'), false)
  assert.equal(passesCategory(places[1], 'Другое'), true)
})

test('categories are listed by name and stay when nothing in them is shown', () => {
  assert.deepEqual(categoryCounts(places, [places[0], places[1]]), [
    { category: 'Зима', count: 0 },
    { category: 'Зоопарк', count: 1 },
    { category: 'Музеи', count: 0 },
    { category: 'Другое', count: 1 },
  ])
})
