import { useMemo, useState, useEffect, useRef } from 'react'
import { calendarMonths, monthGrid, eventsByDay, MONTH_NAMES, WEEKDAY_NAMES } from './calendarDates'
import { formatDay } from './timeStatus'

// At most this many dots are drawn in a day cell; the pop-up lists them all.
const MAX_DOTS = 3

// What a first or last day of a run says in the pop-up, e.g. "daily until
// 20 Dec" or "daily since 4 Dec, last day".
function markLabel({ mark, from, to, last }, today) {
  if (mark === 'start') return to ? `daily until ${formatDay(to, today)}` : 'starts'
  if (mark === 'end') {
    if (!from) return 'last day'
    return `daily since ${formatDay(from, today)}${last ? ', last day' : ''}`
  }
  return null
}

// One line of the pop-up: the event, as a link to its page when it has one.
function DayEvent({ entry, today }) {
  const { event } = entry
  const where = event.placeName || event.locationText
  const details = [markLabel(entry, today), event.timeNote, where].filter(Boolean).join(' · ')
  return (
    <li className="event-calendar__popup-item">
      {event.url ? (
        <a
          className="event-calendar__popup-title"
          href={event.url}
          target="_blank"
          rel="noopener noreferrer"
          title="Open the event's page in a new tab"
        >
          {event.title}
        </a>
      ) : (
        <span className="event-calendar__popup-title">{event.title}</span>
      )}
      {details && <span className="event-calendar__popup-details">{details}</span>}
    </li>
  )
}

// A day of the month. With events it shows dots and, on hover, focus or tap,
// a pop-up listing them. Tapping pins the pop-up so its links can be used.
function DayCell({ date, today, entries, isActive, isPinned, column, onHover, onLeave, onTogglePin }) {
  const dayNumber = Number(date.slice(8))
  const classes = ['event-calendar__day']
  if (date === today) classes.push('event-calendar__day--today')
  if (date < today) classes.push('event-calendar__day--past')

  if (!entries) {
    return <div className={classes.join(' ')}><span className="event-calendar__number">{dayNumber}</span></div>
  }

  classes.push('event-calendar__day--busy')
  if (isActive) classes.push('event-calendar__day--active')
  const label = `${formatDay(date)}: ${entries.length} ${entries.length === 1 ? 'event' : 'events'}`
  // The pop-up opens towards the middle so it stays inside the month.
  const side = column >= 4 ? 'right' : 'left'

  return (
    <div className={classes.join(' ')} onMouseEnter={() => onHover(date)} onMouseLeave={onLeave}>
      <button
        type="button"
        className="event-calendar__day-button"
        aria-label={label}
        aria-expanded={isActive}
        onClick={() => onTogglePin(date)}
        onFocus={() => onHover(date)}
      >
        <span className="event-calendar__number">{dayNumber}</span>
        <span className="event-calendar__dots" aria-hidden="true">
          {entries.slice(0, MAX_DOTS).map(({ event, mark }) => (
            <span key={event.id} className={`event-calendar__dot event-calendar__dot--${mark}`} />
          ))}
          {entries.length > MAX_DOTS && (
            <span className="event-calendar__more">+{entries.length - MAX_DOTS}</span>
          )}
        </span>
      </button>
      {isActive && (
        <div className={`event-calendar__popup event-calendar__popup--${side}`} role="dialog" aria-label={label}>
          <div className="event-calendar__popup-date">
            {formatDay(date, today)}
            {isPinned && (
              <button
                type="button"
                className="event-calendar__popup-close"
                onClick={() => onTogglePin(date)}
                aria-label="Close"
              >
                ✕
              </button>
            )}
          </div>
          <ul className="event-calendar__popup-list">
            {entries.map((entry) => (
              <DayEvent key={entry.event.id} entry={entry} today={today} />
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

// Three months as ordinary calendar grids, the current month first. A day on
// which something happens carries a dot; its pop-up says what. Seasons are
// left out, an event on several days in a row is marked on its first and
// last day only (see eventDayMarks), and days before today carry nothing.
export default function EventCalendar({ events, today, monthCount = 3 }) {
  // The day whose pop-up is showing, and whether a tap pinned it open.
  const [activeDay, setActiveDay] = useState(null)
  const [pinned, setPinned] = useState(false)
  const rootRef = useRef(null)

  const months = useMemo(() => calendarMonths(today, monthCount), [today, monthCount])
  const days = useMemo(() => eventsByDay(events, today), [events, today])

  // A pinned pop-up closes on Escape or on a click outside the calendar.
  useEffect(() => {
    if (!pinned) return
    const close = () => { setPinned(false); setActiveDay(null) }
    // Escape closes only the pop-up; it must not also reset the page's
    // filters, which the app does on Escape (a listener on window).
    const onKey = (e) => {
      if (e.key !== 'Escape') return
      e.stopPropagation()
      close()
    }
    const onClick = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) close() }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onClick)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onClick)
    }
  }, [pinned])

  const handleHover = (date) => { if (!pinned) setActiveDay(date) }
  const handleLeave = () => { if (!pinned) setActiveDay(null) }
  const handleTogglePin = (date) => {
    if (pinned && activeDay === date) {
      setPinned(false)
      setActiveDay(null)
    } else {
      setPinned(true)
      setActiveDay(date)
    }
  }

  return (
    <div className="event-calendar" ref={rootRef}>
      {months.map(({ year, month }) => (
        <section className="event-calendar__month" key={`${year}-${month}`}>
          <h3 className="event-calendar__title">{MONTH_NAMES[month - 1]} {year}</h3>
          <div className="event-calendar__grid">
            {WEEKDAY_NAMES.map((name) => (
              <div className="event-calendar__weekday" key={name}>{name}</div>
            ))}
            {monthGrid(year, month).flatMap((week, row) => week.map((date, column) => (
              date ? (
                <DayCell
                  key={date}
                  date={date}
                  today={today}
                  entries={days.get(date)}
                  isActive={activeDay === date}
                  isPinned={pinned && activeDay === date}
                  column={column}
                  onHover={handleHover}
                  onLeave={handleLeave}
                  onTogglePin={handleTogglePin}
                />
              ) : (
                <div className="event-calendar__day event-calendar__day--blank" key={`blank-${row}-${column}`} />
              )
            )))}
          </div>
        </section>
      ))}
    </div>
  )
}
