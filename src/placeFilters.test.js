import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PLACE_FILTER, NEAR_MINUTES, isDistant, passesPlaceFilter, placeFilterCounts,
} from './placeFilters.js'

test('thirty minutes is near, more is distant, unknown is near', () => {
  assert.equal(isDistant({ drivingMinutes: NEAR_MINUTES }), false)
  assert.equal(isDistant({ drivingMinutes: NEAR_MINUTES + 1 }), true)
  assert.equal(isDistant({ drivingMinutes: 0 }), false)
  assert.equal(isDistant({}), false)
  assert.equal(isDistant({ drivingMinutes: null }), false)
})

test('by default only near places that are not visited are shown', () => {
  assert.equal(DEFAULT_PLACE_FILTER, 'near')
  assert.equal(passesPlaceFilter({ drivingMinutes: 20 }, 'near'), true)
  assert.equal(passesPlaceFilter({}, 'near'), true)
  assert.equal(passesPlaceFilter({ drivingMinutes: 45 }, 'near'), false)
  assert.equal(passesPlaceFilter({ drivingMinutes: 20, visited: true }, 'near'), false)
})

test('distant shows places more than thirty minutes away that are not visited', () => {
  assert.equal(passesPlaceFilter({ drivingMinutes: 45 }, 'distant'), true)
  assert.equal(passesPlaceFilter({ drivingMinutes: 20 }, 'distant'), false)
  assert.equal(passesPlaceFilter({ drivingMinutes: 45, visited: true }, 'distant'), false)
})

test('visited shows every visited place, near or far', () => {
  assert.equal(passesPlaceFilter({ drivingMinutes: 20, visited: true }, 'visited'), true)
  assert.equal(passesPlaceFilter({ drivingMinutes: 45, visited: true }, 'visited'), true)
  assert.equal(passesPlaceFilter({ visited: true }, 'visited'), true)
  assert.equal(passesPlaceFilter({ drivingMinutes: 20 }, 'visited'), false)
})

test('every place is in exactly one choice, and the counts add up', () => {
  const places = [
    { drivingMinutes: 10 },
    {},
    { drivingMinutes: 50 },
    { drivingMinutes: 10, visited: true },
    { drivingMinutes: 50, visited: true },
  ]
  assert.deepEqual(placeFilterCounts(places), { near: 2, distant: 1, visited: 2 })
  for (const place of places) {
    const matching = ['near', 'distant', 'visited'].filter(f => passesPlaceFilter(place, f))
    assert.equal(matching.length, 1)
  }
})
