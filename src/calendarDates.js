// Date logic for the events calendar: which months to show, how a month is
// laid out in weeks, and on which days an event leaves a mark. Pure
// functions, no I/O. Dates are 'YYYY-MM-DD' strings, as in timeStatus.js.
import { daysBetween } from './timeStatus.js'

const MS_PER_DAY = 24 * 60 * 60 * 1000

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
// Weeks start on Monday, as calendars in Germany do.
export const WEEKDAY_NAMES = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']

// A run of this many days in a row or more is marked only on its first and
// last day, not with a dot on every day: the owner wants an event that is on
// every day between two dates shown by its start and end (decided on
// 2026-12-13). Shorter runs, such as a Saturday and Sunday, mark each day.
export const RUN_DAYS = 3

const pad = (n) => String(n).padStart(2, '0')

export function addDays(date, days) {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + days * MS_PER_DAY).toISOString().slice(0, 10)
}

// The month containing `today` and the ones after it: [{ year, month }],
// month counted from 1.
export function calendarMonths(today, count = 3) {
  const [year, month] = today.split('-').map(Number)
  return Array.from({ length: count }, (_, i) => {
    const index = month - 1 + i
    return { year: year + Math.floor(index / 12), month: (index % 12) + 1 }
  })
}

// A month as rows of seven cells, Monday first. A cell is a date string, or
// null for the days of the neighbouring months.
export function monthGrid(year, month) {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const leading = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7
  const cells = [
    ...Array(leading).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => `${year}-${pad(month)}-${pad(i + 1)}`),
  ]
  while (cells.length % 7 !== 0) cells.push(null)
  const weeks = []
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7))
  return weeks
}

// Splits sorted dates into runs of consecutive days: [[from, to], ...].
function consecutiveRuns(dates) {
  const runs = []
  for (const date of dates) {
    const last = runs[runs.length - 1]
    if (last && addDays(last[1], 1) === date) last[1] = date
    else runs.push([date, date])
  }
  return runs
}

// The marks for one run of consecutive days. `last` says whether the run
// ends on the event's last day.
function runMarks(from, to, last) {
  const length = daysBetween(from, to) + 1
  if (length >= RUN_DAYS) {
    return [
      { date: from, mark: 'start', from, to, last },
      { date: to, mark: 'end', from, to, last },
    ]
  }
  const marks = []
  for (let date = from; date <= to; date = addDays(date, 1)) marks.push({ date, mark: 'day' })
  return marks
}

// The days on which an event is marked in the calendar:
// [{ date, mark, from?, to?, last? }].
//   'day'    it happens on that day
//   'start'  first day of a run of RUN_DAYS or more days in a row, or of an
//            event with no announced end
//   'end'    last day of such a run
// A run carries its first and last day (`from`, `to`) and whether it ends on
// the event's last day (`last`); an event on individual days (5, 6, 8 to 13
// December) can have several runs. A season (a ski area open December to
// April) leaves no marks: it is a time frame, not something that happens on
// particular days. A date known only to the month isn't a day either, so it
// is not marked.
export function eventDayMarks(event) {
  if (event.kind === 'season' || !event.startDate) return []
  if (event.dates && event.dates.length) {
    const runs = consecutiveRuns([...event.dates].sort())
    return runs.flatMap(([from, to], i) => runMarks(from, to, i === runs.length - 1))
  }

  const exactStart = (event.startPrecision || 'day') === 'day'
  const exactEnd = (event.endPrecision || 'day') === 'day'
  const { startDate: start, endDate: end } = event

  if (!end) return exactStart ? [{ date: start, mark: 'start' }] : []
  if (end === start) return exactStart ? [{ date: start, mark: 'day' }] : []

  if (!exactStart || !exactEnd) {
    return [
      ...(exactStart ? [{ date: start, mark: 'start' }] : []),
      ...(exactEnd ? [{ date: end, mark: 'end', last: true }] : []),
    ]
  }
  return runMarks(start, end, true)
}

// Groups events by day: a Map from date to [{ event, mark, ... }], each day's
// entries in the order the events were given. Days before `from` (today, as
// the app passes it) get nothing: the calendar shows no marks in the past.
export function eventsByDay(events, from = null) {
  const days = new Map()
  for (const event of events) {
    for (const entry of eventDayMarks(event)) {
      if (from && entry.date < from) continue
      if (!days.has(entry.date)) days.set(entry.date, [])
      days.get(entry.date).push({ event, ...entry })
    }
  }
  return days
}
