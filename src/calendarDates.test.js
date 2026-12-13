// Run with: npm test   (node --test)
import test from 'node:test'
import assert from 'node:assert/strict'
import { addDays, calendarMonths, monthGrid, eventDayMarks, eventsByDay } from './calendarDates.js'

const dates = (marks) => marks.map((m) => m.date)

test('addDays crosses month and year ends', () => {
  assert.equal(addDays('2026-11-30', 1), '2026-12-01')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2027-03-01', -1), '2027-02-28')
})

test('calendarMonths starts with the current month and rolls over the year', () => {
  assert.deepEqual(calendarMonths('2026-11-30'), [
    { year: 2026, month: 11 }, { year: 2026, month: 12 }, { year: 2027, month: 1 },
  ])
  assert.deepEqual(calendarMonths('2026-12-15', 2), [
    { year: 2026, month: 12 }, { year: 2027, month: 1 },
  ])
})

test('monthGrid lays a month out in Monday-first weeks', () => {
  // December 2026 starts on a Tuesday and has 31 days.
  const weeks = monthGrid(2026, 12)
  assert.deepEqual(weeks[0], [null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'])
  assert.equal(weeks.length, 5)
  assert.deepEqual(weeks[4].slice(0, 4), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'])
  assert.deepEqual(weeks[4].slice(4), [null, null, null])
  // February 2027 starts on a Monday: no leading blanks, exactly four weeks.
  const feb = monthGrid(2027, 2)
  assert.equal(feb[0][0], '2027-02-01')
  assert.equal(feb.length, 4)
  // November 2026 starts on a Sunday: six leading blanks.
  assert.deepEqual(monthGrid(2026, 11)[0], [null, null, null, null, null, null, '2026-11-01'])
})

test('a one-day event marks its day', () => {
  assert.deepEqual(eventDayMarks({ startDate: '2026-12-04', endDate: '2026-12-04' }),
    [{ date: '2026-12-04', mark: 'day' }])
})

test('two days in a row mark both days', () => {
  const marks = eventDayMarks({ startDate: '2026-12-12', endDate: '2026-12-13' })
  assert.deepEqual(dates(marks), ['2026-12-12', '2026-12-13'])
  assert.ok(marks.every((m) => m.mark === 'day'))
})

test('three days in a row or more mark only the first and last day', () => {
  assert.deepEqual(eventDayMarks({ startDate: '2026-12-04', endDate: '2026-12-06' }), [
    { date: '2026-12-04', mark: 'start', from: '2026-12-04', to: '2026-12-06', last: true },
    { date: '2026-12-06', mark: 'end', from: '2026-12-04', to: '2026-12-06', last: true },
  ])
  assert.deepEqual(dates(eventDayMarks({ startDate: '2026-11-13', endDate: '2027-01-10' })),
    ['2026-11-13', '2027-01-10'])
})

test('individual days: single days and pairs one by one, longer runs by their ends', () => {
  const pairs = eventDayMarks({
    startDate: '2026-12-05', endDate: '2026-12-13',
    dates: ['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13'],
  })
  assert.deepEqual(dates(pairs), ['2026-12-05', '2026-12-06', '2026-12-12', '2026-12-13'])
  assert.ok(pairs.every((m) => m.mark === 'day'))

  // 4 to 6 and 8 to 13 December: two runs, each marked at its ends.
  const runs = eventDayMarks({
    startDate: '2026-12-04', endDate: '2026-12-13',
    dates: ['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-08', '2026-12-09',
      '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'],
  })
  assert.deepEqual(runs.map((m) => [m.date, m.mark, m.last]), [
    ['2026-12-04', 'start', false], ['2026-12-06', 'end', false],
    ['2026-12-08', 'start', true], ['2026-12-13', 'end', true],
  ])
})

test('an event with no announced end marks its start only', () => {
  assert.deepEqual(eventDayMarks({ startDate: '2026-12-13', endDate: null }),
    [{ date: '2026-12-13', mark: 'start' }])
})

test('seasons leave no marks, however long or short', () => {
  assert.deepEqual(eventDayMarks({ kind: 'season', startDate: '2026-12-13', endDate: '2027-04-05' }), [])
  assert.deepEqual(eventDayMarks({ kind: 'season', startDate: '2027-03-20', endDate: null }), [])
})

test('a date known only to the month is not marked', () => {
  assert.deepEqual(eventDayMarks({ startDate: '2026-12-15', startPrecision: 'month', endDate: null }), [])
  assert.deepEqual(
    eventDayMarks({ startDate: '2026-12-13', endDate: '2027-03-15', endPrecision: 'month' }),
    [{ date: '2026-12-13', mark: 'start' }],
  )
})

test('eventsByDay groups several events on the same day', () => {
  const baby = { id: 1, startDate: '2026-12-06', endDate: '2026-12-06' }
  const train = { id: 2, startDate: '2026-12-05', endDate: '2026-12-06', dates: ['2026-12-05', '2026-12-06'] }
  const season = { id: 3, kind: 'season', startDate: '2026-12-01', endDate: '2027-03-31' }
  const days = eventsByDay([baby, train, season])
  assert.deepEqual([...days.keys()].sort(), ['2026-12-05', '2026-12-06'])
  assert.deepEqual(days.get('2026-12-06').map((e) => e.event.id), [1, 2])
})

test('eventsByDay leaves the days before `from` empty', () => {
  const rink = { id: 1, startDate: '2026-11-13', endDate: '2027-01-10' }
  const fair = { id: 2, startDate: '2026-12-12', endDate: '2026-12-13' }
  const days = eventsByDay([rink, fair], '2026-12-13')
  assert.deepEqual([...days.keys()].sort(), ['2026-12-13', '2027-01-10'])
})
