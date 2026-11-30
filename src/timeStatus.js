// Works out where an event or season stands in time: not started yet, on now,
// about to end, over. Pure functions, no I/O.
//
// This runs in the browser, not on the server, because the app caches API
// responses for up to a day and a status computed there would go stale.
//
// Dates are 'YYYY-MM-DD' strings throughout; comparing them as strings is the
// same as comparing them as dates.

const MS_PER_DAY = 24 * 60 * 60 * 1000
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

// "Ends in N days" is shown for the last two weeks of something that is on.
export const ENDING_SOON_DAYS = 14
// "Starts in N days" is shown up to two months ahead; "starting soon" is one.
export const COUNTDOWN_DAYS = 60
export const STARTING_SOON_DAYS = 30

// Today's calendar date where the owner lives, whatever the device clock zone.
export function todayInBerlin(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now)
}

function toUTC(date) {
  const [y, m, d] = date.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}

// Whole days from `from` to `to`; negative when `to` is earlier.
export function daysBetween(from, to) {
  return Math.round((toUTC(to) - toUTC(from)) / MS_PER_DAY)
}

// Moves a date by whole years. 29 February becomes 28 February when needed.
export function addYears(date, years) {
  const [y, m, d] = date.split('-').map(Number)
  const lastDay = new Date(Date.UTC(y + years, m, 0)).getUTCDate()
  const day = String(Math.min(d, lastDay)).padStart(2, '0')
  return `${y + years}-${String(m).padStart(2, '0')}-${day}`
}

// "13 Dec", or "13 Dec 2027" when the year differs from today's.
export function formatDay(date, today) {
  const [y, m, d] = date.split('-').map(Number)
  const year = today && today.slice(0, 4) === String(y) ? '' : ` ${y}`
  return `${d} ${MONTHS_SHORT[m - 1]}${year}`
}

// "December", or "December 2027": for dates known only to the month.
export function formatMonth(date, today) {
  const [y, m] = date.split('-').map(Number)
  const year = today && today.slice(0, 4) === String(y) ? '' : ` ${y}`
  return `${MONTHS_LONG[m - 1]}${year}`
}

// The time frame that counts today. A yearly season whose end has passed is
// moved forward by whole years; its dates are then only approximate, because
// next year's exact dates have not been announced.
export function effectiveWindow(event, today) {
  let { startDate: start, endDate: end = null, prepareFrom = null } = event
  let startPrecision = event.startPrecision || 'day'
  let endPrecision = event.endPrecision || 'day'
  let dates = event.dates && event.dates.length ? event.dates : null
  let rolled = false

  if (event.repeatsYearly && start) {
    while ((end || start) < today) {
      start = addYears(start, 1)
      if (end) end = addYears(end, 1)
      if (prepareFrom) prepareFrom = addYears(prepareFrom, 1)
      rolled = true
    }
  }
  if (rolled) {
    startPrecision = 'month'
    endPrecision = 'month'
    dates = null
  }
  return { start, end, startPrecision, endPrecision, prepareFrom, dates, rolled }
}

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

// Returns the status of an event or season on the given day:
//   phase         'upcoming' | 'open' | 'ended' | 'unknown'
//   label         short text for a list row, e.g. "Ends in 5 days"
//   daysToStart   days until it starts (upcoming only)
//   daysToEnd     days until it ends (open, when the end is known to the day)
//   startingSoon  upcoming and within STARTING_SOON_DAYS
//   endingSoon    open and within ENDING_SOON_DAYS of its end
//   approximate   the date behind the label is only known to the month
//   prepare       null, or { state: 'upcoming' | 'now', date, label } while
//                 there is something to do before the start (booking opens)
//   start, end    the time frame used (see effectiveWindow)
export function timeStatus(event, today = todayInBerlin()) {
  const window = effectiveWindow(event, today)
  const { start, end, startPrecision, endPrecision, dates } = window
  const season = event.kind === 'season'
  const status = {
    phase: 'unknown',
    label: 'Date not set',
    daysToStart: null,
    daysToEnd: null,
    startingSoon: false,
    endingSoon: false,
    approximate: false,
    prepare: null,
    start,
    end,
  }
  if (!start) return status

  // Not started yet.
  if (today < start) {
    const days = daysBetween(today, start)
    status.phase = 'upcoming'
    status.daysToStart = days
    status.startingSoon = days <= STARTING_SOON_DAYS
    if (startPrecision === 'month') {
      status.approximate = true
      status.label = `${season ? 'Opens' : 'Starts'} around ${formatMonth(start, today)}`
    } else if (days === 1) {
      status.label = season ? 'Opens tomorrow' : 'Starts tomorrow'
    } else if (days <= COUNTDOWN_DAYS) {
      status.label = `${season ? 'Opens' : 'Starts'} in ${plural(days, 'day')}`
    } else {
      status.label = season
        ? `Closed until ${formatDay(start, today)}`
        : `Starts ${formatDay(start, today)}`
    }

    if (window.prepareFrom) {
      const what = event.prepareNote || 'Booking'
      status.prepare = today < window.prepareFrom
        ? { state: 'upcoming', date: window.prepareFrom, label: `${what} from ${formatDay(window.prepareFrom, today)}` }
        : { state: 'now', date: window.prepareFrom, label: `${what} open` }
    }
    return status
  }

  // Over.
  if (end && end < today) {
    status.phase = 'ended'
    status.label = 'Ended'
    return status
  }

  // Individual days (5, 6, 12, 13 December): between two of them it is not on.
  if (dates) {
    const next = dates.find((d) => d >= today)
    if (next && next !== today) {
      const days = daysBetween(today, next)
      status.phase = 'upcoming'
      status.daysToStart = days
      status.startingSoon = days <= STARTING_SOON_DAYS
      status.label = days === 1 ? 'Next tomorrow' : `Next in ${plural(days, 'day')}`
      return status
    }
    status.phase = 'open'
    status.daysToEnd = daysBetween(today, end)
    status.endingSoon = status.daysToEnd <= ENDING_SOON_DAYS
    status.label = next === dates[dates.length - 1] ? 'Today, last day' : 'Today'
    return status
  }

  // On now.
  status.phase = 'open'
  if (!end) {
    status.label = season ? 'Open now' : 'On now'
    return status
  }
  if (endPrecision === 'month') {
    status.approximate = true
    status.label = `${season ? 'Open' : 'On'} until around ${formatMonth(end, today)}`
    return status
  }
  const days = daysBetween(today, end)
  status.daysToEnd = days
  status.endingSoon = days <= ENDING_SOON_DAYS
  if (days === 0) status.label = start === end ? 'Today' : 'Ends today'
  else if (days === 1) status.label = 'Ends tomorrow'
  else if (status.endingSoon) status.label = `Ends in ${plural(days, 'day')}`
  else status.label = `${season ? 'Open' : 'On'} until ${formatDay(end, today)}`
  return status
}
