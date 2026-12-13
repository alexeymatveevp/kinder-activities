// Run with: npm test   (node --test)
import test from 'node:test'
import assert from 'node:assert/strict'
import { findPastEvents, keepReason } from './pastEvents.js'

const TODAY = '2026-12-20'
let nextId = 1
const event = (fields) => ({
  id: nextId++, kind: 'event', title: 'An event', status: 'active',
  startPrecision: 'day', endPrecision: 'day', repeatsYearly: false, ...fields,
})
const ids = (events) => events.map((e) => e.id)

test('an event that ended weeks ago is removed', () => {
  const old = event({ startDate: '2026-12-01', endDate: '2026-12-05' })
  assert.deepEqual(ids(findPastEvents([old], TODAY).remove), [old.id])
})

test('an event is removed the day after its last day, not on it', () => {
  // Last day 6 December: still on that day, gone on 7 December.
  const e = event({ startDate: '2026-12-04', endDate: '2026-12-06' })
  assert.equal(findPastEvents([e], '2026-12-06').remove.length, 0)
  assert.equal(findPastEvents([e], '2026-12-07').remove.length, 1)
})

test('events that are on, coming, or without an end are kept', () => {
  const running = event({ startDate: '2026-12-01', endDate: '2026-12-30' })
  const coming = event({ startDate: '2027-01-10', endDate: '2027-01-11' })
  const noEnd = event({ startDate: '2026-10-01', endDate: null })
  const found = findPastEvents([running, coming, noEnd], TODAY)
  assert.equal(found.remove.length, 0)
  assert.equal(found.spared.length, 0)
})

test('a season that repeats every year is never removed', () => {
  const ski = event({ kind: 'season', placeId: 1, repeatsYearly: true, startDate: '2024-12-01', endDate: '2025-03-31' })
  assert.equal(findPastEvents([ski], TODAY).remove.length, 0)
})

test('an event with individual days ends on its last day', () => {
  const days = event({
    startDate: '2026-11-01', endDate: '2026-11-15', dates: ['2026-11-01', '2026-11-08', '2026-11-15'],
  })
  assert.equal(findPastEvents([days], TODAY).remove.length, 1)
})

test('an interested event is spared, with or without a note', () => {
  const base = { startDate: '2026-11-01', endDate: '2026-11-02' }
  const liked = event({ ...base, interested: true })
  const found = findPastEvents([liked], TODAY)
  assert.equal(found.remove.length, 0)
  assert.deepEqual(found.spared.map((s) => s.reason), ['interested'])
})

test('not interested, rated and noted events are spared, with the reason', () => {
  const base = { startDate: '2026-11-01', endDate: '2026-11-02' }
  const skipped = event({ ...base, notInterested: true, status: 'rejected' })
  const rated = event({ ...base, userRating: 4 })
  const noted = event({ ...base, userComment: 'Went last year' })
  const blank = event({ ...base, userComment: '   ' })
  const found = findPastEvents([skipped, rated, noted, blank], TODAY)
  assert.deepEqual(ids(found.remove), [blank.id])
  assert.deepEqual(found.spared.map((s) => s.reason), ['not interested', 'rated', 'has a note'])
})

test('a removed event is deleted like any other once it is over', () => {
  const removed = event({ startDate: '2026-11-01', endDate: '2026-11-02', status: 'rejected' })
  assert.equal(findPastEvents([removed], TODAY).remove.length, 1)
})

test('only a set rating counts as the owner\'s mark', () => {
  assert.equal(keepReason({}), null)
  assert.equal(keepReason({ userRating: null }), null)
  assert.equal(keepReason({ userRating: 1 }), 'rated')
})
