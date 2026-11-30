// Run with: npm test   (node --test)
import test from 'node:test'
import assert from 'node:assert/strict'
import { timeStatus, todayInBerlin, daysBetween, addYears, effectiveWindow } from './timeStatus.js'

const TODAY = '2026-11-30'
const event = (fields) => ({ kind: 'event', startPrecision: 'day', endPrecision: 'day', ...fields })
const season = (fields) => event({ kind: 'season', placeId: 1, ...fields })

test('todayInBerlin uses the Berlin calendar day, not UTC', () => {
  // 23:30 UTC on 30 November is already 1 December in Berlin.
  assert.equal(todayInBerlin(new Date('2026-11-30T23:30:00Z')), '2026-12-01')
  assert.equal(todayInBerlin(new Date('2026-11-30T12:00:00Z')), '2026-11-30')
})

test('daysBetween and addYears', () => {
  assert.equal(daysBetween('2026-11-30', '2026-12-12'), 12)
  assert.equal(daysBetween('2026-11-30', '2027-01-10'), 41)
  assert.equal(daysBetween('2026-12-01', '2026-11-30'), -1)
  assert.equal(addYears('2026-12-13', 1), '2027-12-13')
  assert.equal(addYears('2028-02-29', 1), '2029-02-28')
})

test('an event that has not started counts down', () => {
  const s = timeStatus(event({ startDate: '2026-12-12', endDate: '2026-12-13' }), TODAY)
  assert.equal(s.phase, 'upcoming')
  assert.equal(s.daysToStart, 12)
  assert.equal(s.label, 'Starts in 12 days')
  assert.equal(s.startingSoon, true)
})

test('starting tomorrow', () => {
  assert.equal(timeStatus(event({ startDate: '2026-12-01', endDate: '2026-12-01' }), TODAY).label, 'Starts tomorrow')
  assert.equal(timeStatus(season({ startDate: '2026-12-01' }), TODAY).label, 'Opens tomorrow')
})

test('a season far ahead is "closed until", with the year when it differs', () => {
  const s = timeStatus(season({ startDate: '2027-03-20' }), TODAY)
  assert.equal(s.phase, 'upcoming')
  assert.equal(s.label, 'Closed until 20 Mar 2027')
  assert.equal(s.startingSoon, false)
})

test('a season opening soon says "opens in"', () => {
  assert.equal(timeStatus(season({ startDate: '2026-12-13' }), TODAY).label, 'Opens in 13 days')
})

test('a start known only to the month is shown as approximate', () => {
  const s = timeStatus(season({ startDate: '2026-12-15', startPrecision: 'month' }), TODAY)
  assert.equal(s.approximate, true)
  assert.equal(s.label, 'Opens around December')
})

test('something that is on and ends within two weeks is ending soon', () => {
  const s = timeStatus(event({ startDate: '2026-11-13', endDate: '2026-12-10' }), TODAY)
  assert.equal(s.phase, 'open')
  assert.equal(s.daysToEnd, 10)
  assert.equal(s.endingSoon, true)
  assert.equal(s.label, 'Ends in 10 days')
})

test('something that is on with a later end shows the end date', () => {
  const s = timeStatus(event({ startDate: '2026-11-13', endDate: '2027-01-10' }), TODAY)
  assert.equal(s.phase, 'open')
  assert.equal(s.endingSoon, false)
  assert.equal(s.label, 'On until 10 Jan 2027')
  assert.equal(timeStatus(season({ startDate: '2026-11-01', endDate: '2027-03-31' }), TODAY).label, 'Open until 31 Mar 2027')
})

test('last day, single day, and an unannounced end', () => {
  assert.equal(timeStatus(event({ startDate: '2026-11-20', endDate: TODAY }), TODAY).label, 'Ends today')
  assert.equal(timeStatus(event({ startDate: '2026-11-20', endDate: '2026-12-01' }), TODAY).label, 'Ends tomorrow')
  assert.equal(timeStatus(event({ startDate: TODAY, endDate: TODAY }), TODAY).label, 'Today')
  const open = timeStatus(season({ startDate: '2026-11-01', endDate: null }), TODAY)
  assert.equal(open.phase, 'open')
  assert.equal(open.label, 'Open now')
  assert.equal(open.daysToEnd, null)
})

test('an end known only to the month is shown as approximate', () => {
  const s = timeStatus(season({ startDate: '2026-11-20', endDate: '2027-03-15', endPrecision: 'month' }), TODAY)
  assert.equal(s.phase, 'open')
  assert.equal(s.approximate, true)
  assert.equal(s.label, 'Open until around March 2027')
})

test('a past event has ended', () => {
  const s = timeStatus(event({ startDate: '2026-11-27', endDate: '2026-11-29' }), TODAY)
  assert.equal(s.phase, 'ended')
  assert.equal(s.label, 'Ended')
})

test('a yearly season that is over rolls forward and becomes approximate', () => {
  const skyline = season({ startDate: '2026-03-28', endDate: '2026-11-08', repeatsYearly: true })
  const window = effectiveWindow(skyline, TODAY)
  assert.equal(window.start, '2027-03-28')
  assert.equal(window.end, '2027-11-08')
  assert.equal(window.rolled, true)
  const s = timeStatus(skyline, TODAY)
  assert.equal(s.phase, 'upcoming')
  assert.equal(s.approximate, true)
  assert.equal(s.label, 'Opens around March 2027')
})

test('a yearly season that is still running is not rolled', () => {
  const ski = season({ startDate: '2026-11-20', endDate: '2027-03-31', repeatsYearly: true })
  assert.equal(effectiveWindow(ski, TODAY).rolled, false)
  assert.equal(timeStatus(ski, TODAY).phase, 'open')
})

test('individual days: on the day, between days, and after the last', () => {
  const train = event({
    startDate: '2026-12-05', endDate: '2026-12-13',
    dates: ['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13'],
  })
  assert.equal(timeStatus(train, '2026-11-30').label, 'Starts in 5 days')
  assert.equal(timeStatus(train, '2026-12-05').label, 'Today')
  const between = timeStatus(train, '2026-12-08')
  assert.equal(between.phase, 'upcoming')
  assert.equal(between.label, 'Next in 4 days')
  assert.equal(timeStatus(train, '2026-12-11').label, 'Next tomorrow')
  assert.equal(timeStatus(train, '2026-12-13').label, 'Today, last day')
  assert.equal(timeStatus(train, '2026-12-14').phase, 'ended')
})

test('prepare: booking not open yet, then open, then gone once it starts', () => {
  const camping = season({
    startDate: '2027-05-01', endDate: '2027-09-30', prepareFrom: '2027-01-15', prepareNote: 'Booking',
  })
  const before = timeStatus(camping, TODAY)
  assert.deepEqual(before.prepare, { state: 'upcoming', date: '2027-01-15', label: 'Booking from 15 Jan 2027' })
  const during = timeStatus(camping, '2027-02-01')
  assert.deepEqual(during.prepare, { state: 'now', date: '2027-01-15', label: 'Booking open' })
  assert.equal(timeStatus(camping, '2027-06-01').prepare, null)
})

test('an event without a start date is reported as unknown', () => {
  assert.equal(timeStatus(event({ startDate: null }), TODAY).phase, 'unknown')
})
