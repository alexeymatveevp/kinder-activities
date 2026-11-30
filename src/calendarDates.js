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

// An event running longer than this is marked only on its first and last
// day. Marking every day of a two-month ice rink would bury the one-day
// events the calendar is there to show.
export const LONG_RUN_DAYS = 14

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

// The days on which an event is marked in the calendar: [{ date, mark }].
//   'day'    it happens on that day
//   'start'  first day of a long run, or of one with no announced end
//   'end'    last day of a long run
// A season (a ski area open December to April) leaves no marks: it is a
// time frame, not something that happens on particular days. A date known
// only to the month isn't a day either, so it is not marked.
export function eventDayMarks(event) {
  if (event.kind === 'season' || !event.startDate) return []
  if (event.dates && event.dates.length) {
    return event.dates.map((date) => ({ date, mark: 'day' }))
  }

  const exactStart = (event.startPrecision || 'day') === 'day'
  const exactEnd = (event.endPrecision || 'day') === 'day'
  const { startDate: start, endDate: end } = event

  if (!end) return exactStart ? [{ date: start, mark: 'start' }] : []
  if (end === start) return exactStart ? [{ date: start, mark: 'day' }] : []

  if (!exactStart || !exactEnd || daysBetween(start, end) + 1 > LONG_RUN_DAYS) {
    return [
      ...(exactStart ? [{ date: start, mark: 'start' }] : []),
      ...(exactEnd ? [{ date: end, mark: 'end' }] : []),
    ]
  }
  const marks = []
  for (let date = start; date <= end; date = addDays(date, 1)) marks.push({ date, mark: 'day' })
  return marks
}

// Groups events by day: a Map from date to [{ event, mark }], each day's
// entries in the order the events were given.
export function eventsByDay(events) {
  const days = new Map()
  for (const event of events) {
    for (const { date, mark } of eventDayMarks(event)) {
      if (!days.has(date)) days.set(date, [])
      days.get(date).push({ event, mark })
    }
  }
  return days
}
