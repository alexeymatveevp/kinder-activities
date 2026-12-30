import { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import MapScreen from './MapScreen'
import EventCalendar from './EventCalendar.jsx'
import { api } from './api'
import { timeStatus, todayInBerlin, formatDay, formatMonth } from './timeStatus'
import { NOT_INTERESTED_REASONS, reasonLabel } from './notInterestedReasons'
import { ownerMark } from './ownerMarks'
import { GOOGLE_MAPS_URL, addressToCopy, copyNow } from './copyAddress'
import {
  ALL_PLACES, NEAR_MINUTES, VERY_FAR_MINUTES, categoryCounts, isAllPlaces, isChoiceOn, passesCategory,
  passesPlaceFilter, placeFilterCounts, toggleChoice,
} from './placeFilters'
import { DEFAULT_SORT, isAscending, pressSort, sortPlaces } from './placeSort'
import {
  DEFAULT_CATEGORIES, OTHER, categoryFromInput, categoryLabel, categoryStyle, compareCategories,
} from './categories'
import { reloadOnUpdate } from './reloadOnUpdate'
import './App.css'

// The four kinds of thing the app stores. They are the main filter in the
// sidebar; "rejected" is the list of what the user removed.
const TYPE_VIEWS = [
  { id: 'places', icon: '📍', label: 'Places', hint: 'Fixed locations you can visit on an ordinary day' },
  { id: 'events', icon: '📅', label: 'Events', hint: 'Things with a time frame: one-day events, markets, seasons' },
  { id: 'sources', icon: '📑', label: 'Sources', hint: 'Calendars, blogs and aggregators that are read to find places and events' },
  { id: 'links', icon: '🔗', label: 'Useful links', hint: 'Pages worth keeping bookmarked that are not a place or an event' },
]

// The label on a removed row that is not a place.
const REMOVED_TAGS = { source: 'Source', link: 'Link', event: 'Event' }

// Filters on the Events page by where an event stands in time. `test` gets
// the status from timeStatus() and the event.
const WHEN_FILTERS = [
  { id: 'all', label: 'Все', hint: 'Все события, которые ещё не прошли', test: () => true },
  { id: 'new', label: 'Новые', hint: 'Добавлены, но вы их ещё не открывали', test: (s, event) => !event.seenAt },
  { id: 'open', label: 'Идут сейчас', hint: 'Идут сегодня', test: (s) => s.phase === 'open' },
  { id: 'ending', label: 'Скоро закончатся', hint: 'Идут и закончатся в ближайшие две недели', test: (s) => s.endingSoon },
  { id: 'starting', label: 'Скоро начнутся', hint: 'Начнутся в ближайшие 30 дней', test: (s) => s.startingSoon },
  { id: 'prepare', label: 'Готовиться заранее', hint: 'Нужно что-то сделать до начала, например забронировать', test: (s) => s.prepare != null },
  {
    id: 'later',
    label: 'Не сезон',
    hint: 'Сезон закрыт и откроется больше чем через 30 дней',
    test: (s, event) => event.kind === 'season' && s.phase === 'upcoming' && !s.startingSoon,
  },
]

// The choice next to WHEN_FILTERS that lists the events you marked:
// interested or not interested, rated, or with a note (see ownerMarks.js),
// coming ones first, then those that are over. The housekeeping job deletes
// an event once it is over unless you marked it; the marked ones stay for
// history and, once over, are shown only here.
// The choice that lists the events the judge marked as not matching your taste
// (TASTE.md, the judge-events skill). They are hidden from every other list
// and from the calendar until you press Interested on one, which tells the
// judge it was wrong and brings the event back.
const JUDGED_FILTER = {
  id: 'judged-out',
  label: 'Отсеянные',
  hint: 'События, которые судья счёл не в вашем вкусе. Если он ошибся, нажмите Interested',
}

// Judged out and not rescued by the owner: hidden from the lists.
const isJudgedOut = (event) => event.judgeVerdict === 'out' && !event.interested

const MARKED_FILTER = {
  id: 'marked',
  label: 'С отметкой',
  hint: 'События, которые вы отметили, оценили или снабдили заметкой, в том числе прошедшие',
}

// The choices on top of the Places list, after "Все" (see placeFilters.js).
const PLACE_FILTER_BUTTONS = [
  { id: 'near', label: '🚗 Близко', hint: `До ${NEAR_MINUTES} минут на машине или время в пути неизвестно` },
  { id: 'distant', label: '🧭 Далеко', hint: `Больше ${NEAR_MINUTES} минут на машине, но меньше ${VERY_FAR_MINUTES}` },
  { id: 'veryFar', label: '🗺️ Очень далеко', hint: `${VERY_FAR_MINUTES} минут на машине или больше` },
  { id: 'unvisited', label: '🆕 Непосещённые', hint: 'Места, где вы ещё не были' },
  { id: 'visited', label: '✅ Посещённые', hint: 'Места, где вы уже были' },
]

// The orders of the Places list (see placeSort.js).
const PLACE_SORT_BUTTONS = [
  { id: 'recent', label: 'Недавние', hint: 'Сначала недавно изменённые' },
  { id: 'distance', label: 'Расстояние', hint: 'По времени в пути на машине, сначала ближние' },
  { id: 'name', label: 'А–Я', hint: 'По названию' },
  { id: 'category', label: 'Категория', hint: 'По категории, затем по названию' },
  { id: 'stars', label: 'Оценка', hint: 'Сначала с лучшей оценкой' },
]

// What can be open on top of the page: every dialog, and a card's ⋮ menu.
const POPUP_SELECTOR = '[class*="__overlay"], [role="dialog"], [role="menu"]'

reloadOnUpdate(POPUP_SELECTOR)

const STAR_FILTERS = [
  { id: 'all', label: 'Все' },
  { id: 'starred', label: '⭐ С оценкой' },
  { id: 'unrated', label: '☆ Без оценки' },
]

function StarRating({ rating, onRate }) {
  const [hovered, setHovered] = useState(0)
  
  return (
    <div className="star-rating">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          className={`star ${star <= (hovered || rating || 0) ? 'filled' : ''}`}
          onMouseEnter={() => setHovered(star)}
          onMouseLeave={() => setHovered(0)}
          onClick={(e) => {
            e.stopPropagation()
            // If clicking the same rating, remove it
            onRate(star === rating ? null : star)
          }}
          title={star === rating ? 'Click to remove rating' : `Rate ${star} star${star > 1 ? 's' : ''}`}
        >
          ★
        </button>
      ))}
      {rating && <span className="rating-text">{rating}/5</span>}
    </div>
  )
}

function CategorySelect({ category, allCategories, onChange }) {
  const [isAddingNew, setIsAddingNew] = useState(false)
  const [newCategory, setNewCategory] = useState('')
  
  // Merge default categories with any custom ones from data
  const categories = useMemo(() => {
    const all = new Set([...DEFAULT_CATEGORIES, ...allCategories])
    return Array.from(all).sort(compareCategories)
  }, [allCategories])
  
  const handleSelectChange = (e) => {
    const value = e.target.value
    if (value === '__new__') {
      setIsAddingNew(true)
    } else {
      onChange(value)
    }
  }
  
  const handleAddNew = (e) => {
    e.preventDefault()
    e.stopPropagation()
    const trimmed = categoryFromInput(newCategory, categories)
    if (trimmed) {
      onChange(trimmed)
      setNewCategory('')
      setIsAddingNew(false)
    }
  }
  
  const handleCancel = (e) => {
    e.stopPropagation()
    setIsAddingNew(false)
    setNewCategory('')
  }
  
  if (isAddingNew) {
    return (
      <div className="category-select adding-new" onClick={(e) => e.stopPropagation()}>
        <input
          type="text"
          className="new-category-input"
          placeholder="Новая категория…"
          value={newCategory}
          onChange={(e) => setNewCategory(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') handleAddNew(e)
            if (e.key === 'Escape') handleCancel(e)
          }}
          autoFocus
        />
        <button className="add-category-btn" onClick={handleAddNew} title="Add">✓</button>
        <button className="cancel-category-btn" onClick={handleCancel} title="Cancel">✕</button>
      </div>
    )
  }
  
  return (
    <div className="category-select" onClick={(e) => e.stopPropagation()}>
      <select 
        value={category || OTHER}
        onChange={handleSelectChange}
        className={`category-dropdown category-${categoryStyle(category)}`}
      >
        {categories.map(cat => (
          <option key={cat} value={cat}>
            {categoryLabel(cat)}
          </option>
        ))}
        <option value="__new__">➕ Новая…</option>
      </select>
    </div>
  )
}

function ActivityMenu({ activity, onDelete, onToggleVisited, onMoveToSources, onMoveToLinks, onOpenNote, onOpenName, onOpenDetails }) {
  const [isOpen, setIsOpen] = useState(false)
  const menuRef = useRef(null)
  const hasNote = !!(activity.userComment && activity.userComment.trim())

  useEffect(() => {
    if (!isOpen) return
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsOpen(false)
      }
    }
    const handleKey = (e) => {
      if (e.key === 'Escape') setIsOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    document.addEventListener('keydown', handleKey)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
      document.removeEventListener('keydown', handleKey)
    }
  }, [isOpen])

  const close = () => setIsOpen(false)

  return (
    <div className="activity-menu" ref={menuRef}>
      <button
        type="button"
        className="activity-menu__trigger"
        onClick={(e) => { e.stopPropagation(); setIsOpen((v) => !v) }}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        aria-label="More actions"
        title="More actions"
      >
        ⋮
      </button>
      {isOpen && (
        <div className="activity-menu__dropdown" role="menu">
          <button type="button" className="activity-menu__item" role="menuitem" onClick={() => { close(); onOpenName() }}>
            ✏️ Edit name
          </button>
          <button type="button" className="activity-menu__item" role="menuitem" onClick={() => { close(); onOpenDetails() }}>
            🔎 Show details
          </button>
          <button
            type="button"
            className="activity-menu__item"
            role="menuitem"
            title={activity.visited
              ? 'Move this place back to Not visited'
              : 'You have been here'}
            onClick={() => { close(); onToggleVisited() }}
          >
            {activity.visited ? '↩️ Not visited yet' : '✅ Mark as visited'}
          </button>
          <div className="activity-menu__sep" />
          {hasNote ? (
            <button type="button" className="activity-menu__item" role="menuitem" onClick={() => { close(); onOpenNote() }}>
              ✏️ Edit note
            </button>
          ) : (
            <button type="button" className="activity-menu__item" role="menuitem" onClick={() => { close(); onOpenNote() }}>
              📝 Add note
            </button>
          )}
          {activity.url && (
            <button
              type="button"
              className="activity-menu__item"
              role="menuitem"
              title="This is an aggregator, article or calendar, not a place"
              onClick={() => { close(); onMoveToSources() }}
            >
              📑 Move to sources
            </button>
          )}
          {activity.url && (
            <button
              type="button"
              className="activity-menu__item"
              role="menuitem"
              title="This is a page worth bookmarking, not somewhere to go"
              onClick={() => { close(); onMoveToLinks() }}
            >
              🔗 Move to useful links
            </button>
          )}
          <div className="activity-menu__sep" />
          <button
            type="button"
            className="activity-menu__item activity-menu__item--danger"
            role="menuitem"
            onClick={() => { close(); onDelete() }}
          >
            🗑️ Remove
          </button>
        </div>
      )}
    </div>
  )
}

function NoteModal({ activity, onSave, onClose }) {
  const [text, setText] = useState(activity?.userComment || '')

  if (!activity) return null

  const handleSave = () => {
    onSave(text)
    onClose()
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleSave()
  }

  return (
    <div className="note-modal__overlay" onClick={onClose}>
      <div className="note-modal__dialog" onClick={(e) => e.stopPropagation()}>
        <h3 className="note-modal__title">
          {activity.userComment ? 'Edit note' : 'Add note'}
        </h3>
        <div className="note-modal__activity">{activity.shortName || activity.url}</div>
        <textarea
          className="note-modal__textarea"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Add a note about this activity..."
          autoFocus
          rows={5}
        />
        <div className="note-modal__actions">
          <span className="note-modal__hint">Ctrl+Enter to save, Esc to cancel</span>
          <button type="button" className="note-modal__cancel" onClick={onClose}>Cancel</button>
          <button type="button" className="note-modal__save" onClick={handleSave}>Save</button>
        </div>
      </div>
    </div>
  )
}

// The pop-up behind an event's "Interested" button: only an optional note, in
// any language. Opened again on an event that is already marked, it shows the
// saved note and can take the interest back.
// `onSubmit({ note })` and `onClear()` throw on failure, which is shown here.
function InterestedModal({ event, onSubmit, onClear, onClose }) {
  const [note, setNote] = useState(event.interested ? (event.userComment || '') : '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const run = async (action) => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await action()
      onClose()
    } catch (err) {
      setError(err?.message || 'Failed to save.')
      setSubmitting(false)
    }
  }

  const save = () => run(() => onSubmit({ note: note.trim() }))

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save()
  }

  return (
    <div className="note-modal__overlay" onClick={onClose} onKeyDown={handleKeyDown}>
      <div
        className="note-modal__dialog not-interested__dialog"
        role="dialog"
        aria-label="Interested"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="note-modal__title">👍 Interested</h3>
        <div className="note-modal__activity">{event.title}</div>

        <textarea
          className="note-modal__textarea"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="A note, if you like: what appeals to you, in English or Russian"
          autoFocus
          rows={3}
          maxLength={2000}
        />

        {error && <div className="not-interested__error">⚠️ {error}</div>}

        <div className="note-modal__actions">
          <span className="note-modal__hint">The event stays in your list. Ctrl+Enter to save, Esc to cancel</span>
          {event.interested && (
            <button
              type="button"
              className="note-modal__cancel"
              onClick={() => run(onClear)}
              disabled={submitting}
              title="Take the interest back; the note is deleted too"
            >
              No longer interested
            </button>
          )}
          <button type="button" className="note-modal__cancel" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button type="button" className="note-modal__save" onClick={save} disabled={submitting}>
            {submitting ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  )
}

// The pop-up behind an event's "Not interested" button: quick-pick reasons
// (any number), an optional note in any language, and a way to skip the
// reason. Opened again on an event that is already marked, it shows the saved
// reasons and note and can take the mark back.
// `onSubmit({ reasons, note })` and `onClear()` throw on failure, which is
// shown here.
function NotInterestedModal({ event, onSubmit, onClear, onClose }) {
  const [reasons, setReasons] = useState(event.notInterested ? (event.notInterestedReasons || []) : [])
  const [note, setNote] = useState(event.notInterested ? (event.userComment || '') : '')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const run = async (action) => {
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      await action()
      onClose()
    } catch (err) {
      setError(err?.message || 'Failed to save.')
      setSubmitting(false)
    }
  }

  const submit = (chosen) => run(() => onSubmit({ reasons: chosen, note: note.trim() }))

  const toggle = (id) =>
    setReasons(prev => (prev.includes(id) ? prev.filter(r => r !== id) : [...prev, id]))

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit(reasons)
  }

  return (
    <div className="note-modal__overlay" onClick={onClose} onKeyDown={handleKeyDown}>
      <div
        className="note-modal__dialog not-interested__dialog"
        role="dialog"
        aria-label="Not interested"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="note-modal__title">👎 Not interested</h3>
        <div className="note-modal__activity">{event.title}</div>

        <div className="reason-chips" role="group" aria-label="Why not?">
          {NOT_INTERESTED_REASONS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              className={`reason-chip ${reasons.includes(id) ? 'selected' : ''}`}
              aria-pressed={reasons.includes(id)}
              onClick={() => toggle(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <textarea
          className="note-modal__textarea"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="A note, if you like: in English or Russian"
          autoFocus
          rows={3}
          maxLength={2000}
        />

        {error && <div className="not-interested__error">⚠️ {error}</div>}

        <div className="note-modal__actions">
          <span className="note-modal__hint">Pick any reasons. The event stays in your list. Ctrl+Enter to save, Esc to cancel</span>
          {event.notInterested && (
            <button
              type="button"
              className="note-modal__cancel"
              onClick={() => run(onClear)}
              disabled={submitting}
              title="Take it back; the reasons and the note are deleted too"
            >
              Interested after all
            </button>
          )}
          <button type="button" className="note-modal__cancel" onClick={onClose} disabled={submitting}>
            Cancel
          </button>
          <button
            type="button"
            className="note-modal__cancel"
            onClick={() => submit([])}
            disabled={submitting}
            title="Mark the event as not interesting without picking a reason; the note is still saved"
          >
            Without a reason
          </button>
          <button
            type="button"
            className="note-modal__save"
            onClick={() => submit(reasons)}
            disabled={submitting || reasons.length === 0}
          >
            {submitting ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  )
}

function AddActivityModal({ onSave, onClose }) {
  const [url, setUrl] = useState('')
  const [mapsLink, setMapsLink] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const trimmedUrl = url.trim()
  const trimmedMaps = mapsLink.trim()

  let urlValid = true
  let urlMessage = null
  if (trimmedUrl) {
    try {
      const parsed = new URL(trimmedUrl)
      if (!/^https?:$/.test(parsed.protocol)) {
        urlValid = false
        urlMessage = 'URL must start with http:// or https://'
      } else if (isGoogleMapsUrl(trimmedUrl)) {
        urlValid = false
        urlMessage = 'That looks like a Google Maps link — paste it in the Maps field below.'
      }
    } catch {
      urlValid = false
      urlMessage = 'Not a valid URL'
    }
  }

  let mapsValid = true
  let mapsMessage = null
  if (trimmedMaps && !isGoogleMapsUrl(trimmedMaps)) {
    mapsValid = false
    mapsMessage = 'Must be a Google Maps URL (e.g. google.com/maps/..., maps.app.goo.gl/...)'
  }

  const hasInput = !!(trimmedUrl || trimmedMaps)
  const canSubmit = hasInput && urlValid && mapsValid && !submitting

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      await onSave({
        url: trimmedUrl || undefined,
        googleMapsLink: trimmedMaps || undefined,
      })
      onClose()
    } catch (err) {
      setError(err?.message || 'Failed to add activity.')
      setSubmitting(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (!submitting) onClose()
    }
  }

  const willCrawl = trimmedUrl && urlValid

  return (
    <div className="note-modal__overlay" onClick={submitting ? undefined : onClose}>
      <div
        className="note-modal__dialog add-modal__dialog"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <h3 className="note-modal__title">Add new activity</h3>
        <p className="add-modal__hint">
          Paste an activity URL, a Google Maps link, or both. The pipeline runs
          when an activity URL is provided (~30–60s).
        </p>

        <form onSubmit={handleSubmit} className="add-modal__form">
          <label className="add-modal__field">
            <span className="add-modal__label">Activity URL</span>
            <input
              type="url"
              inputMode="url"
              className="add-modal__input"
              placeholder="https://www.example-activity.de"
              value={url}
              onChange={(e) => { setUrl(e.target.value); setError(null) }}
              disabled={submitting}
              autoFocus
            />
            {urlMessage && (
              <span className="add-modal__error">{urlMessage}</span>
            )}
          </label>

          <label className="add-modal__field">
            <span className="add-modal__label">Google Maps link (optional)</span>
            <input
              type="url"
              inputMode="url"
              className="add-modal__input"
              placeholder="https://www.google.com/maps/place/..."
              value={mapsLink}
              onChange={(e) => { setMapsLink(e.target.value); setError(null) }}
              disabled={submitting}
            />
            {mapsMessage && (
              <span className="add-modal__error">{mapsMessage}</span>
            )}
          </label>

          {error && <div className="add-modal__server-error">⚠️ {error}</div>}

          <div className="note-modal__actions">
            <span className="note-modal__hint">
              {submitting && willCrawl ? 'Analysing — this can take ~60s…' : 'Esc to cancel'}
            </span>
            <button
              type="button"
              className="note-modal__cancel"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="note-modal__save"
              disabled={!canSubmit}
            >
              {submitting ? '⏳ Adding…' : 'Add activity'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

// Adds a useful link: a URL and, optionally, the name to show for it.
function AddLinkModal({ onSave, onClose }) {
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)

  const trimmedUrl = url.trim()
  let urlMessage = null
  if (trimmedUrl) {
    try {
      if (!/^https?:$/.test(new URL(trimmedUrl).protocol)) {
        urlMessage = 'URL must start with http:// or https://'
      }
    } catch {
      urlMessage = 'Not a valid URL'
    }
  }
  const canSubmit = !!trimmedUrl && !urlMessage && !submitting

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!canSubmit) return
    setSubmitting(true)
    setError(null)
    try {
      await onSave({ url: trimmedUrl, name: name.trim() || undefined })
      onClose()
    } catch (err) {
      setError(err?.message || 'Failed to add the link.')
      setSubmitting(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      if (!submitting) onClose()
    }
  }

  return (
    <div className="note-modal__overlay" onClick={submitting ? undefined : onClose}>
      <div
        className="note-modal__dialog add-modal__dialog"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <h3 className="note-modal__title">Add useful link</h3>
        <p className="add-modal__hint">
          A page to keep bookmarked. It is saved as it is; nothing is analysed.
        </p>

        <form onSubmit={handleSubmit} className="add-modal__form">
          <label className="add-modal__field">
            <span className="add-modal__label">URL</span>
            <input
              type="url"
              inputMode="url"
              className="add-modal__input"
              placeholder="https://www.example.de"
              value={url}
              onChange={(e) => { setUrl(e.target.value); setError(null) }}
              disabled={submitting}
              autoFocus
            />
            {urlMessage && (
              <span className="add-modal__error">{urlMessage}</span>
            )}
          </label>

          <label className="add-modal__field">
            <span className="add-modal__label">Name (optional)</span>
            <input
              type="text"
              className="add-modal__input"
              placeholder="Shown instead of the address"
              value={name}
              onChange={(e) => { setName(e.target.value); setError(null) }}
              disabled={submitting}
            />
          </label>

          {error && <div className="add-modal__server-error">⚠️ {error}</div>}

          <div className="note-modal__actions">
            <span className="note-modal__hint">Esc to cancel</span>
            <button
              type="button"
              className="note-modal__cancel"
              onClick={onClose}
              disabled={submitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="note-modal__save"
              disabled={!canSubmit}
            >
              {submitting ? '⏳ Adding…' : 'Add link'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function NameModal({ activity, onSave, onClose }) {
  const [value, setValue] = useState(activity?.shortName || '')

  if (!activity) return null

  const handleSave = () => {
    onSave(value.trim())
    onClose()
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') onClose()
    if (e.key === 'Enter') {
      e.preventDefault()
      handleSave()
    }
  }

  return (
    <div className="note-modal__overlay" onClick={onClose}>
      <div className="note-modal__dialog" onClick={(e) => e.stopPropagation()}>
        <h3 className="note-modal__title">Edit name</h3>
        <div className="note-modal__activity">{activity.url || activity.googleMapsLink}</div>
        <input
          type="text"
          className="name-modal__input"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Activity name"
          autoFocus
        />
        <div className="note-modal__actions">
          <span className="note-modal__hint">Enter to save, Esc to cancel</span>
          <button type="button" className="note-modal__cancel" onClick={onClose}>Cancel</button>
          <button type="button" className="note-modal__save" onClick={handleSave}>Save</button>
        </div>
      </div>
    </div>
  )
}

// Mirrors the backend isGoogleMapsUrl() in node-server/server.js — keep in sync.
const GOOGLE_HOST_RE = /^(?:.+\.)?google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/

function isGoogleMapsUrl(input) {
  if (!input || typeof input !== 'string') return false
  let parsed
  try {
    parsed = new URL(input.trim())
  } catch {
    return false
  }
  if (!/^https?:$/.test(parsed.protocol)) return false
  const host = (parsed.hostname || '').toLowerCase()
  const path = (parsed.pathname || '').toLowerCase()
  if (host === 'maps.app.goo.gl') return true
  if (host === 'goo.gl' && path.startsWith('/maps')) return true
  if (GOOGLE_HOST_RE.test(host)) {
    if (host.split('.', 1)[0] === 'maps') return true
    if (path.startsWith('/maps')) return true
  }
  return false
}

// Try to extract { lat, lng, zoom } from a Google Maps URL like
// .../@48.2046,11.5888,17.22z/... — covers most "share from Maps" links.
// Returns null if the URL doesn't carry coordinates inline (e.g. short links
// like maps.app.goo.gl/... that require a redirect to resolve).
function extractMapsCoords(url) {
  if (!url) return null
  const match = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?)z)?/)
  if (!match) return null
  return {
    lat: match[1],
    lng: match[2],
    zoom: match[3] || null,
  }
}

// Google Maps zoom: ~10 = full city, ~12 = central districts, ~17 = street.
// We force a city-scale view so a place's surroundings are always visible.
const MAP_PREFERRED_ZOOM = 11

function buildMapsEmbedSrc(activity) {
  const coords = extractMapsCoords(activity.googleMapsLink)
  if (coords) {
    const parsed = coords.zoom != null ? parseFloat(coords.zoom) : NaN
    const zoom = Number.isFinite(parsed)
      ? Math.min(parsed, MAP_PREFERRED_ZOOM)
      : MAP_PREFERRED_ZOOM
    return `https://maps.google.com/maps?q=${coords.lat},${coords.lng}&z=${zoom}&output=embed`
  }
  if (activity.address) {
    return `https://maps.google.com/maps?q=${encodeURIComponent(activity.address)}&z=${MAP_PREFERRED_ZOOM}&output=embed`
  }
  return null
}

function formatMinutes(min) {
  if (min == null) return null
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h ${min % 60}min`
}

function MapsLinkForm({ activity, onSave, label = '🗺️ Add a Google Maps link' }) {
  const [value, setValue] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const trimmed = value.trim()
  const isValid = trimmed === '' ? false : isGoogleMapsUrl(trimmed)
  const showInlineError = trimmed !== '' && !isValid

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!isValid || saving) return
    setSaving(true)
    setError(null)
    try {
      await onSave(activity.id, trimmed)
      // On success, the parent re-renders with googleMapsLink set, so this
      // form is unmounted automatically.
    } catch (err) {
      setError(err.message || 'Failed to save Google Maps link.')
      setSaving(false)
    }
  }

  return (
    <form className="details-modal__maps-form" onSubmit={handleSubmit}>
      <label htmlFor="maps-link-input" className="details-modal__maps-label">
        {label}
      </label>
      <div className="details-modal__maps-row">
        <input
          id="maps-link-input"
          type="url"
          inputMode="url"
          className="details-modal__maps-input"
          placeholder="https://www.google.com/maps/place/..."
          value={value}
          onChange={(e) => { setValue(e.target.value); setError(null) }}
          disabled={saving}
          autoFocus
        />
        <button
          type="submit"
          className="details-modal__maps-save"
          disabled={!isValid || saving}
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      {showInlineError && (
        <div className="details-modal__maps-error">
          That doesn't look like a Google Maps URL.
          Try a link from <code>maps.google.com</code>, <code>google.com/maps</code>, or <code>maps.app.goo.gl</code>.
        </div>
      )}
      {error && <div className="details-modal__maps-error">{error}</div>}
    </form>
  )
}

function DetailsModal({ activity, onClose, onSaveMapsLink, onReanalyse }) {
  const [reanalysing, setReanalysing] = useState(false)
  const [reanalyseError, setReanalyseError] = useState(null)
  const [editingMapsLink, setEditingMapsLink] = useState(false)

  useEffect(() => {
    if (!activity) return
    const handleKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', handleKey)
    return () => document.removeEventListener('keydown', handleKey)
  }, [activity, onClose])

  if (!activity) return null

  const hasMapsLink = !!activity.googleMapsLink
  const embedSrc = hasMapsLink ? buildMapsEmbedSrc(activity) : null
  // Short Maps links (maps.app.goo.gl/..., goo.gl/maps/...) don't carry
  // inline coordinates, so they cannot appear as a pin on the multi-pin map.
  const mapsLinkLacksCoords = hasMapsLink && extractMapsCoords(activity.googleMapsLink) == null
  const driving = formatMinutes(activity.drivingMinutes)
  const transit = formatMinutes(activity.transitMinutes)
  const distance = activity.distanceKm != null ? `${activity.distanceKm} km` : null

  // Reanalyse needs a website to crawl; a map-only place has none.
  const canReanalyse = !!(activity.url && onReanalyse)

  const handleReanalyseClick = async () => {
    if (!canReanalyse || reanalysing) return
    setReanalysing(true)
    setReanalyseError(null)
    try {
      await onReanalyse(activity.id)
    } catch (err) {
      setReanalyseError(err?.message || 'Reanalyse failed.')
    } finally {
      setReanalysing(false)
    }
  }

  const travelItems = []
  if (driving) travelItems.push({ icon: '🚗', label: 'Driving', text: driving })
  if (transit) travelItems.push({ icon: '🚌', label: 'Transit', text: `~${transit}` })
  if (distance) travelItems.push({ label: 'Distance', text: distance })

  const travelNode = travelItems.length > 0 ? (
    <span className="details-modal__travel">
      {travelItems.map((item, i) => (
        <span key={i} className="details-modal__travel-item" title={item.label}>
          {item.icon && (
            <span className="details-modal__travel-icon" aria-hidden="true">
              {item.icon}
            </span>
          )}
          {item.text}
        </span>
      ))}
    </span>
  ) : null

  const rows = [
    ['Description', activity.description],
    ['Note', activity.userComment],
    ['Open hours', activity.openHours],
    ['Address', activity.address],
    ['Travel', travelNode],
    ['Price', activity.price],
  ].filter(([, value]) => value)

  return (
    <div className="note-modal__overlay" onClick={onClose}>
      <div className="note-modal__dialog details-modal__dialog" onClick={(e) => e.stopPropagation()}>
        <div className="details-modal__header">
          <div className="details-modal__title-block">
            <h3 className="note-modal__title details-modal__title">
              {activity.shortName || 'Unnamed Activity'}
            </h3>
            {activity.url && (
              <a
                className="details-modal__url"
                href={activity.url}
                target="_blank"
                rel="noopener noreferrer"
                title={activity.url}
              >
                {activity.url}
              </a>
            )}
          </div>
          <div className="details-modal__header-actions">
            {canReanalyse && (
              <button
                type="button"
                className="details-modal__reanalyse"
                onClick={handleReanalyseClick}
                disabled={reanalysing}
                title="Re-fetch and re-extract this activity from its website. Your name and category are kept."
              >
                {reanalysing ? '⏳ Reanalysing…' : '🔄 Reanalyse'}
              </button>
            )}
            <button
              type="button"
              className="details-modal__close"
              onClick={onClose}
              aria-label="Close"
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>

        {reanalyseError && (
          <div className="details-modal__reanalyse-error">
            ⚠️ {reanalyseError}
          </div>
        )}

        {rows.length > 0 && (
          <dl className="details-modal__rows">
            {rows.map(([label, value]) => (
              <div className="details-modal__row" key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        )}

        {hasMapsLink ? (
          <div className="details-modal__map-section">
            <div className="details-modal__map-link-row">
              <a
                href={activity.googleMapsLink}
                target="_blank"
                rel="noopener noreferrer"
                className="details-modal__map-link"
              >
                🗺️ Open in Google Maps
              </a>
              {!mapsLinkLacksCoords && (
                <button
                  type="button"
                  className="details-modal__map-change"
                  onClick={() => setEditingMapsLink((v) => !v)}
                  title="Replace the saved Google Maps link"
                >
                  {editingMapsLink ? 'Cancel' : '✏️ Change'}
                </button>
              )}
            </div>
            {!mapsLinkLacksCoords && editingMapsLink && (
              <MapsLinkForm
                activity={activity}
                onSave={async (id, link) => {
                  await onSaveMapsLink(id, link)
                  setEditingMapsLink(false)
                }}
                label="Replace the Google Maps link"
              />
            )}
            {mapsLinkLacksCoords && (
              <div className="details-modal__short-link-warning">
                ⚠️ This is a short Maps link (no inline coordinates), so this
                place can't be pinned on the Map view. To fix, open it in
                Google Maps, copy the long URL from the address bar (look for
                <code> @lat,lng,zoomz</code>), and paste it here:
                <MapsLinkForm
                  activity={activity}
                  onSave={onSaveMapsLink}
                  label="Replace with a long-form link"
                />
              </div>
            )}
            {embedSrc ? (
              <iframe
                title="Google Maps location"
                className="details-modal__map"
                src={embedSrc}
                loading="lazy"
                referrerPolicy="no-referrer-when-downgrade"
                allowFullScreen
              />
            ) : (
              <div className="details-modal__map-fallback">
                Map preview is unavailable for this link. Open it in Google Maps using the link above.
              </div>
            )}
          </div>
        ) : (
          <MapsLinkForm activity={activity} onSave={onSaveMapsLink} />
        )}
      </div>
    </div>
  )
}

// Copies the address (or the name, when there is no address) and opens Google
// Maps, ready to paste it into the search.
function CopyAddressButton({ place }) {
  const [result, setResult] = useState(null)
  const text = addressToCopy(place)

  useEffect(() => {
    if (!result) return
    const timer = setTimeout(() => setResult(null), 2500)
    return () => clearTimeout(timer)
  }, [result])

  if (!text) return null

  const handleClick = () => {
    setResult(copyNow(text) ? 'copied' : 'failed')
    window.open(GOOGLE_MAPS_URL, '_blank', 'noopener,noreferrer')
  }

  return (
    <button
      type="button"
      className={`activity-list-item__copy ${result ? `activity-list-item__copy--${result}` : ''}`}
      onClick={handleClick}
      title={`Copy "${text}" and open Google Maps`}
    >
      {result === 'copied' ? '✓ Copied' : result === 'failed' ? '⚠️ Not copied' : '📋 Copy address'}
    </button>
  )
}

function ActivityCard({ activity, onRatingChange, onRemove, onCategoryChange, onVisitedChange, onMoveToSources, onMoveToLinks, onOpenNote, onOpenName, onOpenDetails, allCategories }) {
  const handleRemove = () => {
    onRemove(activity.id)
  }

  const handleCategorySelect = (newCategory) => {
    onCategoryChange(activity.id, newCategory)
  }

  const driving = formatMinutes(activity.drivingMinutes)
  const transit = formatMinutes(activity.transitMinutes)
  const hasNote = !!(activity.userComment && activity.userComment.trim())

  const handleRowClick = (e) => {
    // Ignore clicks on inner interactive controls — they have their own behavior.
    if (e.target.closest('button, input, select, textarea, a, label, [role="menu"]')) {
      return
    }
    // Cmd+click on Mac, Ctrl+click on Windows/Linux → open details popup.
    if (e.metaKey || e.ctrlKey) {
      e.preventDefault()
      onOpenDetails(activity)
      return
    }
    // A place without a website has nothing to open, so show its details.
    if (!activity.url) {
      onOpenDetails(activity)
      return
    }
    window.open(activity.url, '_blank', 'noopener,noreferrer')
  }

  const handleRowKeyDown = (e) => {
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      // Same modifier semantics as click: Cmd/Ctrl + Enter opens details.
      if (e.metaKey || e.ctrlKey) {
        onOpenDetails(activity)
        return
      }
      if (activity.url) window.open(activity.url, '_blank', 'noopener,noreferrer')
      else onOpenDetails(activity)
    }
  }

  return (
    <article
      className="activity-list-item activity-list-item--place"
      onClick={handleRowClick}
      onKeyDown={handleRowKeyDown}
      role={activity.url ? 'link' : 'button'}
      tabIndex={0}
      title={
        activity.url
          ? `Open ${activity.url} in new tab (⌘/Ctrl+click for details)`
          : 'Click for details'
      }
    >
      <div className="activity-list-item__name activity-list-item__name--stacked">
        <span className="activity-list-item__name-text">
          {activity.shortName || 'Unnamed Activity'}
        </span>
        {activity.visited && (
          <span className="activity-list-item__visited" title="You have been here">✅ Visited</span>
        )}
        {hasNote && (
          <button
            type="button"
            className="activity-list-item__user-note"
            onClick={() => onOpenNote(activity)}
            title="Click to edit note"
          >
            {activity.userComment}
          </button>
        )}
      </div>

      <div className="activity-list-item__travel">
        {driving && <span title="By car">🚗 {driving}</span>}
        {transit && <span title="By public transport, a rough estimate">🚌 ~{transit}</span>}
      </div>

      <CopyAddressButton place={activity} />

      <StarRating
        rating={activity.userRating}
        onRate={(rating) => onRatingChange(activity.id, rating)}
      />

      <div className="activity-list-item__category">
        <CategorySelect
          category={activity.category}
          allCategories={allCategories}
          onChange={handleCategorySelect}
        />
      </div>

      <ActivityMenu
        activity={activity}
        onDelete={handleRemove}
        onToggleVisited={() => onVisitedChange(activity.id, !activity.visited)}
        onMoveToSources={() => onMoveToSources(activity.id)}
        onMoveToLinks={() => onMoveToLinks(activity.id)}
        onOpenNote={() => onOpenNote(activity)}
        onOpenName={() => onOpenName(activity)}
        onOpenDetails={() => onOpenDetails(activity)}
      />
    </article>
  )
}

// A removed place, event, source or link: read-only, with a way back.
function RejectedCard({ item, kind, onRestore }) {
  const name = (kind === 'place' ? item.shortName : kind === 'event' ? item.title : item.name) || 'Unnamed'
  const link = item.url || item.googleMapsLink
  return (
    <article className="activity-list-item activity-list-item--rejected">
      <div className="activity-list-item__name">
        <span className="activity-list-item__name-text">{name}</span>
      </div>
      {kind !== 'place' && (
        <span className="activity-list-item__tag">{REMOVED_TAGS[kind]}</span>
      )}
      {kind === 'event' && item.notInterested && (
        <span className="activity-list-item__tag" title="You removed it because it is not your kind of thing">
          👎 Not interested
        </span>
      )}
      {kind === 'event' && item.notInterested && (item.notInterestedReasons || []).map(id => (
        <span key={id} className="activity-list-item__tag">{reasonLabel(id)}</span>
      ))}
      {kind === 'event' && item.notInterested && item.userComment && (
        <span className="activity-list-item__rejected-note" title={item.userComment}>📝 {item.userComment}</span>
      )}
      {link && (
        <a
          className="activity-list-item__rejected-url"
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          title={link}
        >
          {link}
        </a>
      )}
      {item.rejectedAt && (
        <span className="activity-list-item__rejected-date">Removed {item.rejectedAt}</span>
      )}
      <button
        type="button"
        className="activity-list-item__restore"
        onClick={() => onRestore(item.id)}
        title="Put this back in the list"
      >
        ↩️ Restore
      </button>
    </article>
  )
}

// A source (a calendar, blog or aggregator that is read to find places and
// events) or a useful link (a page worth keeping bookmarked). Both are a name
// and a URL that can be rated, annotated, moved to another list or removed.
// `moves` lists the other lists it can go to: [{ label, title, onMove }].
function SourceCard({ source, onRatingChange, onOpenNote, moves, onRemove }) {
  const hasNote = !!(source.userComment && source.userComment.trim())
  return (
    <article className="activity-list-item activity-list-item--source">
      <div className="activity-list-item__name">
        <a
          className="activity-list-item__name-text activity-list-item__source-link"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
          title={source.url}
        >
          {source.name || source.url}
        </a>
      </div>

      <StarRating rating={source.userRating} onRate={(rating) => onRatingChange(source.id, rating)} />

      <button
        type="button"
        className="activity-list-item__note"
        onClick={() => onOpenNote(source)}
        title={hasNote ? 'Click to edit note' : 'Add a note'}
      >
        <span className="activity-list-item__note-icon" aria-hidden="true">📝</span>
        <span className="activity-list-item__note-text">{hasNote ? source.userComment : 'Add note'}</span>
      </button>

      {moves.map(({ label, title, onMove }) => (
        <button
          key={label}
          type="button"
          className="activity-list-item__restore"
          onClick={() => onMove(source.id)}
          title={title}
        >
          {label}
        </button>
      ))}
      <button
        type="button"
        className="activity-list-item__restore"
        onClick={() => onRemove(source.id)}
        title="Remove from this list"
      >
        🗑️ Remove
      </button>
    </article>
  )
}

// "12 Dec", "12 to 13 Dec", "5, 6, 12, 13 Dec", or "around December" when the
// date is only known to the month.
function formatEventDates(event, today) {
  const start = event.startPrecision === 'month'
    ? `around ${formatMonth(event.startDate, today)}`
    : formatDay(event.startDate, today)
  if (event.dates && event.dates.length > 1) {
    return event.dates.map(d => formatDay(d, today)).join(', ')
  }
  if (!event.endDate) return `from ${start}`
  if (event.endDate === event.startDate) return start
  const end = event.endPrecision === 'month'
    ? `around ${formatMonth(event.endDate, today)}`
    : formatDay(event.endDate, today)
  return `${start} to ${end}`
}

// Colour of the status label: about to end, about to start, on now, or later.
function statusTone(status) {
  if (status.endingSoon) return 'ending'
  if (status.phase === 'open') return 'open'
  if (status.startingSoon) return 'starting'
  return 'later'
}

// "kindaling.de" from a source page's address: the short name shown for it.
function hostLabel(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

// An event or a season: when it is, where, and where it stands today.
function EventCard({ event, status, today, onRemove, onInterested, onNotInterested, onSeen }) {
  // New until the owner opens its link (or clicks the mark itself).
  const isNew = !event.seenAt
  const markSeen = () => { if (isNew) onSeen(event.id) }
  // The title opens the organiser's own page; when that is not known, the
  // first source page it was found on.
  const sourceUrls = event.sourceUrls || []
  const mainLink = event.url || sourceUrls[0]
  const where = event.placeName || event.locationText
  const title = event.kind === 'season' && event.placeName
    ? `${event.placeName}: ${event.title}`
    : event.title
  return (
    <article className="activity-list-item activity-list-item--event">
      <div className="activity-list-item__name activity-list-item__name--stacked">
        {mainLink ? (
          <a
            className="activity-list-item__name-text activity-list-item__source-link"
            href={mainLink}
            target="_blank"
            rel="noopener noreferrer"
            title={event.url ? `Organiser's page: ${event.url}` : `Found on: ${mainLink}`}
            onClick={markSeen}
            onAuxClick={markSeen}
          >
            {title}
          </a>
        ) : (
          <span className="activity-list-item__name-text">{title}</span>
        )}
        <span className="activity-list-item__meta">
          {formatEventDates(event, today)}
          {where && event.kind !== 'season' ? ` · ${where}` : ''}
          {event.timeNote ? ` · ${event.timeNote}` : ''}
        </span>
        {event.notInterested && (event.notInterestedReasons || []).length > 0 && (
          <span className="activity-list-item__reasons">
            {event.notInterestedReasons.map(id => (
              <span key={id} className="activity-list-item__tag">{reasonLabel(id)}</span>
            ))}
          </span>
        )}
        {(event.interested || event.notInterested) && event.userComment && (
          <span className="activity-list-item__interest-note" title={event.userComment}>
            📝 {event.userComment}
          </span>
        )}
        {event.judgeVerdict === 'out' && (
          <span
            className="activity-list-item__judge-note"
            title={event.interested
              ? 'The judge marked this out; you marked it interested, so it is back in the lists'
              : 'Hidden by the judge as not your taste. Press Interested if it got this wrong'}
          >
            ⚖️ {event.interested ? 'Judge was wrong: ' : 'Judged out: '}{event.judgeReason}
          </span>
        )}
        {sourceUrls.length > 0 && (
          <span className="activity-list-item__found-on">
            Found on
            {sourceUrls.map((url) => (
              <a
                key={url}
                className="source-chip"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title={url}
                onClick={markSeen}
                onAuxClick={markSeen}
              >
                {hostLabel(url)}
              </a>
            ))}
          </span>
        )}
      </div>

      {isNew && (
        <button
          type="button"
          className="time-status time-status--new"
          onClick={markSeen}
          title="Found recently and not opened yet. Click to mark as seen."
        >
          New
        </button>
      )}
      <span className={`time-status time-status--${statusTone(status)}`}>{status.label}</span>
      {status.prepare && (
        <span className="time-status time-status--prepare">{status.prepare.label}</span>
      )}
      {event.interested && (
        <span className="activity-list-item__tag" title="You marked this event as interesting">
          👍 Interested
        </span>
      )}
      {event.notInterested && (
        <span className="activity-list-item__tag" title="You marked this event as not your kind of thing">
          👎 Not interested
        </span>
      )}

      <div className="activity-list-item__actions">
        <button
          type="button"
          className={`activity-list-item__restore ${event.interested ? 'activity-list-item__restore--interested' : ''}`}
          onClick={() => onInterested(event)}
          aria-pressed={event.interested === true}
          title={event.interested
            ? 'You are interested in this event. Click to change the note or take it back.'
            : 'Remember that this is your kind of thing. The event stays in the list.'}
        >
          👍 Interested
        </button>
        <button
          type="button"
          className={`activity-list-item__restore ${event.notInterested ? 'activity-list-item__restore--not-interested' : ''}`}
          onClick={() => onNotInterested(event)}
          aria-pressed={event.notInterested === true}
          title={event.notInterested
            ? 'You are not interested in this event. Click to change the reasons or take it back.'
            : 'Remember that this is not your kind of thing. The event stays in the list.'}
        >
          👎 Not interested
        </button>
        <button
          type="button"
          className="activity-list-item__restore"
          onClick={() => onRemove(event.id)}
          title="Remove this event"
        >
          🗑️ Remove
        </button>
      </div>
    </article>
  )
}

function matchesEventSearch(event, query) {
  return (
    event.title?.toLowerCase().includes(query) ||
    event.description?.toLowerCase().includes(query) ||
    event.placeName?.toLowerCase().includes(query) ||
    event.locationText?.toLowerCase().includes(query)
  )
}

// Case-insensitive match of a lower-cased query against a place's text fields.
function matchesSearch(activity, query) {
  return (
    activity.shortName?.toLowerCase().includes(query) ||
    activity.description?.toLowerCase().includes(query) ||
    activity.url?.toLowerCase().includes(query) ||
    activity.address?.toLowerCase().includes(query) ||
    categoryLabel(activity.category).toLowerCase().includes(query) ||
    activity.services?.some(s => s.toLowerCase().includes(query))
  )
}

function matchesSourceSearch(source, query) {
  return (
    source.name?.toLowerCase().includes(query) ||
    source.url?.toLowerCase().includes(query) ||
    source.userComment?.toLowerCase().includes(query)
  )
}

function LoadingSpinner() {
  return (
    <div className="loading-container">
      <div className="loading-spinner"></div>
      <p>Loading activities...</p>
    </div>
  )
}

function ErrorMessage({ message, onRetry }) {
  return (
    <div className="error-container">
      <div className="error-icon">⚠️</div>
      <p>{message}</p>
      {onRetry && (
        <button className="retry-btn" onClick={onRetry}>
          🔄 Retry
        </button>
      )}
    </div>
  )
}

function App() {
  const [activities, setActivities] = useState([])
  // Places the user removed. Kept on record so research never proposes them
  // again; shown in the "Removed" view, where they can be restored.
  const [rejected, setRejected] = useState([])
  // Sources (calendars, blogs, aggregators) and the removed ones.
  const [sources, setSources] = useState([])
  const [rejectedSources, setRejectedSources] = useState([])
  const [sourceNoteId, setSourceNoteId] = useState(null)
  // Useful links (pages worth keeping bookmarked) and the removed ones.
  const [links, setLinks] = useState([])
  const [rejectedLinks, setRejectedLinks] = useState([])
  const [linkNoteId, setLinkNoteId] = useState(null)
  const [addLinkOpen, setAddLinkOpen] = useState(false)
  // The event whose "Not interested" pop-up is open.
  const [notInterestedEventId, setNotInterestedEventId] = useState(null)
  const [interestedEventId, setInterestedEventId] = useState(null)
  // Events (one-time events and seasons) and the removed ones.
  const [events, setEvents] = useState([])
  const [rejectedEvents, setRejectedEvents] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState(null)
  // Which list is shown: 'places' | 'events' | 'sources' | 'links' | 'rejected'.
  const [view, setView] = useState('places')
  // 'all' | 'starred' | 'unrated', applied to whichever list is shown.
  const [starFilter, setStarFilter] = useState('all')
  // One of WHEN_FILTERS, applied to the list on the Events page.
  const [whenFilter, setWhenFilter] = useState('all')
  // The choices on top of the Places list (see placeFilters.js).
  const [placeFilter, setPlaceFilter] = useState(ALL_PLACES)
  // The order of the Places list (see placeSort.js).
  const [placeSort, setPlaceSort] = useState(DEFAULT_SORT)
  // The category chosen in the sidebar: 'all' or one category.
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [noteModalId, setNoteModalId] = useState(null)
  const [nameModalId, setNameModalId] = useState(null)
  const [detailsModalId, setDetailsModalId] = useState(null)
  const [addModalOpen, setAddModalOpen] = useState(false)
  const [currentScreen, setCurrentScreen] = useState('list') // 'list' | 'map'
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const [sidebarDragX, setSidebarDragX] = useState(null) // null = not dragging, number = current position
  const searchInputRef = useRef(null)
  const sidebarRef = useRef(null)
  const touchStartX = useRef(null)
  const touchStartY = useRef(null)
  const isDragging = useRef(false)
  const sidebarWidth = useRef(280)

  // Block body scroll when sidebar is open or being dragged
  useEffect(() => {
    const shouldBlockScroll = isMobileMenuOpen || sidebarDragX !== null
    if (shouldBlockScroll) {
      document.body.style.overflow = 'hidden'
      document.body.style.touchAction = 'none'
    } else {
      document.body.style.overflow = ''
      document.body.style.touchAction = ''
    }
    return () => {
      document.body.style.overflow = ''
      document.body.style.touchAction = ''
    }
  }, [isMobileMenuOpen, sidebarDragX])

  // Swipe gesture handling for mobile menu - follows finger
  useEffect(() => {
    const handleTouchStart = (e) => {
      const startX = e.touches[0].clientX
      touchStartX.current = startX
      touchStartY.current = e.touches[0].clientY
      
      // Get sidebar width
      if (sidebarRef.current) {
        sidebarWidth.current = sidebarRef.current.offsetWidth
      }
      
      // Start dragging if: from left edge (to open) or sidebar is open (to close)
      if (startX < 30 || isMobileMenuOpen) {
        isDragging.current = true
      }
    }

    const handleTouchMove = (e) => {
      if (!isDragging.current || touchStartX.current === null) return
      
      const currentX = e.touches[0].clientX
      const currentY = e.touches[0].clientY
      const deltaX = Math.abs(currentX - touchStartX.current)
      const deltaY = Math.abs(currentY - touchStartY.current)
      
      // If horizontal movement is significant, prevent vertical scroll
      if (deltaX > 10 && deltaX > deltaY) {
        e.preventDefault()
      }
      
      // Cancel if scrolling vertically more than horizontally
      if (deltaY > 50 && deltaY > deltaX) {
        isDragging.current = false
        setSidebarDragX(null)
        return
      }
      
      // Calculate sidebar position
      let position
      if (isMobileMenuOpen) {
        // Dragging to close: start from 0 (fully open)
        position = Math.min(0, currentX - touchStartX.current)
      } else {
        // Dragging to open: start from -sidebarWidth (fully closed)
        position = Math.min(0, -sidebarWidth.current + currentX)
      }
      
      setSidebarDragX(position)
    }

    const handleTouchEnd = (e) => {
      if (!isDragging.current) {
        touchStartX.current = null
        touchStartY.current = null
        return
      }
      
      const endX = e.changedTouches[0].clientX
      const deltaX = endX - touchStartX.current
      const velocity = deltaX / 10 // Simple velocity estimate
      
      // Decide whether to open or close based on position and velocity
      if (sidebarDragX !== null) {
        const threshold = -sidebarWidth.current / 2
        const shouldOpen = sidebarDragX > threshold || velocity > 5
        const shouldClose = sidebarDragX < threshold || velocity < -5
        
        if (isMobileMenuOpen) {
          setIsMobileMenuOpen(!shouldClose)
        } else {
          setIsMobileMenuOpen(shouldOpen)
        }
      }
      
      // Reset
      isDragging.current = false
      touchStartX.current = null
      touchStartY.current = null
      setSidebarDragX(null)
    }

    document.addEventListener('touchstart', handleTouchStart, { passive: true })
    document.addEventListener('touchmove', handleTouchMove, { passive: false })
    document.addEventListener('touchend', handleTouchEnd, { passive: true })

    return () => {
      document.removeEventListener('touchstart', handleTouchStart)
      document.removeEventListener('touchmove', handleTouchMove)
      document.removeEventListener('touchend', handleTouchEnd)
    }
  }, [isMobileMenuOpen, sidebarDragX])

  // Calculate sidebar style for dragging
  const getSidebarStyle = () => {
    if (sidebarDragX !== null && typeof window !== 'undefined' && window.innerWidth <= 768) {
      // During drag: follow finger, no transition
      return {
        transform: `translateX(${sidebarDragX}px)`,
        transition: 'none'
      }
    }
    // Not dragging: use CSS classes for animation
    return {}
  }

  // Fetch the active places and the removed ones
  const fetchActivities = useCallback(async () => {
    setIsLoading(true)
    setError(null)

    try {
      const [
        active, removed, activeSources, removedSources, activeEvents, removedEvents,
        activeLinks, removedLinks,
      ] = await Promise.all([
        api.listPlaces('active'),
        api.listPlaces('rejected'),
        api.listSources('active'),
        api.listSources('rejected'),
        api.listEvents('active'),
        api.listEvents('rejected'),
        api.listLinks('active'),
        api.listLinks('rejected'),
      ])
      setActivities(active)
      setRejected(removed)
      setSources(activeSources)
      setRejectedSources(removedSources)
      setEvents(activeEvents)
      setRejectedEvents(removedEvents)
      setLinks(activeLinks)
      setRejectedLinks(removedLinks)
    } catch (err) {
      console.error('Error fetching activities:', err)
      setError('Failed to load activities. Please check your connection.')
    } finally {
      setIsLoading(false)
    }
  }, [])

  // Load activities on mount
  useEffect(() => {
    fetchActivities()
  }, [fetchActivities])

  // All unique categories from activities (for CategorySelect)
  const allCategories = useMemo(() => {
    return Array.from(new Set(activities.map(a => a.category).filter(Boolean)))
  }, [activities])
  
  const query = searchQuery.trim().toLowerCase()
  // With a search term, results from all four types are shown together.
  const searching = query !== ''

  const passesStar = useCallback((item) => {
    if (starFilter === 'starred') return !!item.userRating
    if (starFilter === 'unrated') return !item.userRating
    return true
  }, [starFilter])

  // Places, in the chosen order. The choices on top of the list and the category narrow it, but a search looks
  // through every place, so it is not narrowed by them.
  const filteredActivities = useMemo(() => {
    const result = activities.filter(a => passesStar(a) && (query
      ? matchesSearch(a, query)
      : passesPlaceFilter(a, placeFilter) && passesCategory(a, categoryFilter)))
    return sortPlaces(result, placeSort)
  }, [activities, passesStar, query, placeFilter, categoryFilter, placeSort])

  const placeCounts = useMemo(
    () => placeFilterCounts(
      activities.filter(a => passesStar(a) && passesCategory(a, categoryFilter)), placeFilter),
    [activities, passesStar, categoryFilter, placeFilter]
  )

  // The sidebar's categories, counted under the other filters.
  const categoriesShown = useMemo(
    () => activities.filter(a => passesStar(a) && passesPlaceFilter(a, placeFilter)),
    [activities, passesStar, placeFilter]
  )
  const categories = useMemo(
    () => categoryCounts(activities, categoriesShown),
    [activities, categoriesShown]
  )

  // Events with where they stand today. Ended ones drop out of the list (a
  // yearly season never ends: it rolls forward). On now comes first, then
  // upcoming by start date.
  const today = todayInBerlin()
  const datedEvents = useMemo(
    () => events.map(event => ({ event, status: timeStatus(event, today) })),
    [events, today]
  )
  // Events that are not over and that the judge did not mark out. Those the
  // judge marked out are only under the Judged out filter.
  const liveEvents = useMemo(
    () => datedEvents.filter(({ event, status }) => status.phase !== 'ended' && !isJudgedOut(event)),
    [datedEvents]
  )
  // Events that are over and that you marked, most recently ended first.
  // Only the С отметкой (marked) filter shows them.
  const pastMarkedEvents = useMemo(() => (
    datedEvents
      .filter(({ event, status }) => status.phase === 'ended' && ownerMark(event))
      .filter(({ event }) => !query || matchesEventSearch(event, query))
      .sort((a, b) => (b.status.end || '').localeCompare(a.status.end || ''))
  ), [datedEvents, query])
  const showingMarked = whenFilter === MARKED_FILTER.id
  // Events the judge marked out and that are not over, by start date,
  // including those you since marked interested, so the judge's misses stay
  // visible here.
  const judgedOutEvents = useMemo(() => (
    datedEvents
      .filter(({ event, status }) => status.phase !== 'ended' && event.judgeVerdict === 'out')
      .filter(({ event }) => !query || matchesEventSearch(event, query))
      .sort((a, b) => (a.status.start || '').localeCompare(b.status.start || ''))
  ), [datedEvents, query])
  const showingJudged = whenFilter === JUDGED_FILTER.id
  const filteredEvents = useMemo(() => {
    const result = liveEvents.filter(({ event }) => !query || matchesEventSearch(event, query))
    const rank = (status) => (status.phase === 'open' ? 0 : 1)
    return result.sort((a, b) =>
      rank(a.status) - rank(b.status) ||
      (a.status.phase === 'open'
        ? (a.status.end || '9999').localeCompare(b.status.end || '9999')
        : (a.status.start || '').localeCompare(b.status.start || ''))
    )
  }, [liveEvents, query])

  // The Events page narrows its list further by time ("Ending soon", ...).
  // The calendar above it is not narrowed this way: it is a time view itself.
  const activeWhen = WHEN_FILTERS.find(f => f.id === whenFilter) || WHEN_FILTERS[0]
  const markedEvents = useMemo(() => [
    ...filteredEvents.filter(({ event }) => ownerMark(event)),
    ...pastMarkedEvents,
  ], [filteredEvents, pastMarkedEvents])
  const listedEvents = useMemo(
    () => (showingMarked
      ? markedEvents
      : showingJudged
        ? judgedOutEvents
        : filteredEvents.filter(({ event, status }) => activeWhen.test(status, event))),
    [showingMarked, markedEvents, showingJudged, judgedOutEvents, filteredEvents, activeWhen]
  )
  const whenCounts = useMemo(() => ({
    ...Object.fromEntries(WHEN_FILTERS.map(f => [
      f.id,
      filteredEvents.filter(({ event, status }) => f.test(status, event)).length,
    ])),
    [MARKED_FILTER.id]: markedEvents.length,
    [JUDGED_FILTER.id]: judgedOutEvents.length,
  }), [filteredEvents, markedEvents, judgedOutEvents])

  // What the calendar marks: the events that are not over, narrowed by the
  // search. It marks nothing before today (see EventCalendar).
  const calendarEvents = useMemo(
    () => filteredEvents.map(({ event }) => event),
    [filteredEvents]
  )

  // Sources, best rated first.
  const filteredSources = useMemo(() => {
    const result = sources.filter(s => passesStar(s) && (!query || matchesSourceSearch(s, query)))
    return result.sort((a, b) =>
      (b.userRating || 0) - (a.userRating || 0) || (a.name || '').localeCompare(b.name || '')
    )
  }, [sources, passesStar, query])

  // Useful links, in the same order as sources. They share the search fields.
  const filteredLinks = useMemo(() => {
    const result = links.filter(l => passesStar(l) && (!query || matchesSourceSearch(l, query)))
    return result.sort((a, b) =>
      (b.userRating || 0) - (a.userRating || 0) || (a.name || '').localeCompare(b.name || '')
    )
  }, [links, passesStar, query])

  // The "Removed" view: rejected places, events, sources and links, newest first.
  const showingRejected = view === 'rejected'
  const filteredRejected = useMemo(() => {
    const all = [
      ...rejected.map(item => ({ kind: 'place', item })),
      ...rejectedEvents.map(item => ({ kind: 'event', item })),
      ...rejectedSources.map(item => ({ kind: 'source', item })),
      ...rejectedLinks.map(item => ({ kind: 'link', item })),
    ]
    const matches = {
      place: matchesSearch, event: matchesEventSearch, source: matchesSourceSearch, link: matchesSourceSearch,
    }
    const result = query ? all.filter(({ kind, item }) => matches[kind](item, query)) : all
    return result.sort((a, b) =>
      (b.item.rejectedAt || '').localeCompare(a.item.rejectedAt || '')
    )
  }, [rejected, rejectedEvents, rejectedSources, rejectedLinks, query])
  const removedCount = rejected.length + rejectedEvents.length + rejectedSources.length + rejectedLinks.length

  const typeCounts = {
    places: filteredActivities.length,
    events: filteredEvents.length,
    sources: filteredSources.length,
    links: filteredLinks.length,
  }
  const foundCount = typeCounts.places + typeCounts.events + typeCounts.sources + typeCounts.links

  // What the map shows: places and events that have a Google Maps link. It
  // follows the type filter (Places or Events); with a search, or on a view
  // that has no locations of its own, it shows both. An event at a place
  // without a link of its own uses the place's.
  const mapItems = useMemo(() => {
    const placeLinks = new Map(activities.map(a => [a.id, a.googleMapsLink]))
    const eventItems = filteredEvents.map(({ event, status }) => ({
      id: `event-${event.id}`,
      shortName: event.title,
      mapNote: `Event · ${status.label}`,
      userComment: event.userComment,
      googleMapsLink: event.googleMapsLink || placeLinks.get(event.placeId),
    }))
    const showPlaces = searching || view !== 'events'
    const showEvents = searching || view !== 'places'
    return [
      ...(showPlaces ? filteredActivities : []),
      ...(showEvents ? eventItems : []),
    ].filter(item => item.googleMapsLink)
  }, [activities, filteredActivities, filteredEvents, searching, view])

  // Replace one place in local state with the version the server returned.
  const replacePlace = useCallback((place) => {
    setActivities(prev => prev.map(a => (a.id === place.id ? place : a)))
  }, [])

  const handleRatingChange = useCallback(async (id, rating) => {
    try {
      replacePlace(await api.updatePlace(id, { userRating: rating }, 'Failed to update rating'))
    } catch (error) {
      console.error('Error updating rating:', error)
      alert('Failed to update rating. Please try again.')
    }
  }, [replacePlace])

  // Removing moves the place to the "Removed" view; it can be restored there.
  const handleRemove = useCallback(async (id) => {
    try {
      const place = await api.rejectPlace(id)
      setActivities(prev => prev.filter(a => a.id !== id))
      setRejected(prev => [place, ...prev.filter(a => a.id !== id)])
    } catch (error) {
      console.error('Error removing activity:', error)
      alert('Failed to remove activity. Please try again.')
    }
  }, [])

  const handleRestore = useCallback(async (id) => {
    try {
      const place = await api.restorePlace(id)
      setRejected(prev => prev.filter(a => a.id !== id))
      setActivities(prev => [place, ...prev.filter(a => a.id !== id)])
    } catch (error) {
      console.error('Error restoring activity:', error)
      alert('Failed to restore activity. Please try again.')
    }
  }, [])

  const handleVisitedChange = useCallback(async (id, visited) => {
    try {
      replacePlace(await api.updatePlace(id, { visited }, 'Failed to update visited'))
    } catch (error) {
      console.error('Error updating visited:', error)
      alert('Failed to update visited. Please try again.')
    }
  }, [replacePlace])

  const handleCategoryChange = useCallback(async (id, category) => {
    try {
      replacePlace(await api.updatePlace(id, { category }, 'Failed to update category'))
    } catch (error) {
      console.error('Error updating category:', error)
      alert('Failed to update category. Please try again.')
    }
  }, [replacePlace])

  const handleCommentChange = useCallback(async (id, comment) => {
    try {
      replacePlace(await api.updatePlace(id, { userComment: comment }, 'Failed to update comment'))
    } catch (error) {
      console.error('Error updating comment:', error)
      alert('Failed to update comment. Please try again.')
    }
  }, [replacePlace])

  // ---- Sources ----

  const replaceSource = useCallback((source) => {
    setSources(prev => prev.map(s => (s.id === source.id ? source : s)))
  }, [])

  const handleSourceRatingChange = useCallback(async (id, rating) => {
    try {
      replaceSource(await api.updateSource(id, { userRating: rating }, 'Failed to update rating'))
    } catch (error) {
      console.error('Error updating source rating:', error)
      alert('Failed to update rating. Please try again.')
    }
  }, [replaceSource])

  const handleSourceCommentChange = useCallback(async (id, comment) => {
    try {
      replaceSource(await api.updateSource(id, { userComment: comment }, 'Failed to update note'))
    } catch (error) {
      console.error('Error updating source note:', error)
      alert('Failed to update note. Please try again.')
    }
  }, [replaceSource])

  const handleRemoveSource = useCallback(async (id) => {
    try {
      const source = await api.rejectSource(id)
      setSources(prev => prev.filter(s => s.id !== id))
      setRejectedSources(prev => [source, ...prev.filter(s => s.id !== id)])
    } catch (error) {
      console.error('Error removing source:', error)
      alert('Failed to remove source. Please try again.')
    }
  }, [])

  const handleRestoreSource = useCallback(async (id) => {
    try {
      const source = await api.restoreSource(id)
      setRejectedSources(prev => prev.filter(s => s.id !== id))
      setSources(prev => [source, ...prev.filter(s => s.id !== id)])
    } catch (error) {
      console.error('Error restoring source:', error)
      alert('Failed to restore source. Please try again.')
    }
  }, [])

  // A place that is really an aggregator or article leaves the places list.
  const handleMoveToSources = useCallback(async (placeId) => {
    try {
      const source = await api.convertPlaceToSource(placeId)
      setActivities(prev => prev.filter(a => a.id !== placeId))
      setSources(prev => [source, ...prev])
    } catch (error) {
      console.error('Error moving place to sources:', error)
      alert(error.message || 'Failed to move to sources.')
    }
  }, [])

  // The reverse: a source that is really a place.
  const handleMoveToPlaces = useCallback(async (sourceId) => {
    try {
      const place = await api.convertSourceToPlace(sourceId)
      setSources(prev => prev.filter(s => s.id !== sourceId))
      setActivities(prev => [place, ...prev])
    } catch (error) {
      console.error('Error moving source to places:', error)
      alert(error.message || 'Failed to move to places.')
    }
  }, [])

  // ---- Useful links ----

  const replaceLink = useCallback((link) => {
    setLinks(prev => prev.map(l => (l.id === link.id ? link : l)))
  }, [])

  const handleLinkRatingChange = useCallback(async (id, rating) => {
    try {
      replaceLink(await api.updateLink(id, { userRating: rating }, 'Failed to update rating'))
    } catch (error) {
      console.error('Error updating link rating:', error)
      alert('Failed to update rating. Please try again.')
    }
  }, [replaceLink])

  const handleLinkCommentChange = useCallback(async (id, comment) => {
    try {
      replaceLink(await api.updateLink(id, { userComment: comment }, 'Failed to update note'))
    } catch (error) {
      console.error('Error updating link note:', error)
      alert('Failed to update note. Please try again.')
    }
  }, [replaceLink])

  const handleRemoveLink = useCallback(async (id) => {
    try {
      const link = await api.rejectLink(id)
      setLinks(prev => prev.filter(l => l.id !== id))
      setRejectedLinks(prev => [link, ...prev.filter(l => l.id !== id)])
    } catch (error) {
      console.error('Error removing link:', error)
      alert('Failed to remove link. Please try again.')
    }
  }, [])

  const handleRestoreLink = useCallback(async (id) => {
    try {
      const link = await api.restoreLink(id)
      setRejectedLinks(prev => prev.filter(l => l.id !== id))
      setLinks(prev => [link, ...prev.filter(l => l.id !== id)])
    } catch (error) {
      console.error('Error restoring link:', error)
      alert('Failed to restore link. Please try again.')
    }
  }, [])

  // Throws on failure so the form that called it can show the server's message.
  const handleAddLink = useCallback(async (body) => {
    const link = await api.createLink(body)
    // Adding a URL that was removed earlier restores it.
    setRejectedLinks(prev => prev.filter(l => l.id !== link.id))
    setLinks(prev => [link, ...prev.filter(l => l.id !== link.id)])
  }, [])

  // A place that is really a page worth bookmarking leaves the places list.
  const handleMovePlaceToLinks = useCallback(async (placeId) => {
    try {
      const link = await api.convertPlaceToLink(placeId)
      setActivities(prev => prev.filter(a => a.id !== placeId))
      setLinks(prev => [link, ...prev])
    } catch (error) {
      console.error('Error moving place to useful links:', error)
      alert(error.message || 'Failed to move to useful links.')
    }
  }, [])

  // A source that is only worth bookmarking, not reading for findings.
  const handleMoveSourceToLinks = useCallback(async (sourceId) => {
    try {
      const link = await api.convertSourceToLink(sourceId)
      setSources(prev => prev.filter(s => s.id !== sourceId))
      setLinks(prev => [link, ...prev])
    } catch (error) {
      console.error('Error moving source to useful links:', error)
      alert(error.message || 'Failed to move to useful links.')
    }
  }, [])

  // The reverse: a link that should be read for places and events.
  const handleMoveLinkToSources = useCallback(async (linkId) => {
    try {
      const source = await api.convertLinkToSource(linkId)
      setLinks(prev => prev.filter(l => l.id !== linkId))
      setSources(prev => [source, ...prev])
    } catch (error) {
      console.error('Error moving useful link to sources:', error)
      alert(error.message || 'Failed to move to sources.')
    }
  }, [])

  // ---- Events ----

  const replaceEvent = useCallback((event) => {
    setEvents(prev => prev.map(e => (e.id === event.id ? event : e)))
  }, [])

  // Opening an event's link (or clicking its "New" mark) makes it seen. A
  // failure is only logged: the link has opened, and the mark stays for next time.
  const handleEventSeen = useCallback(async (id) => {
    try {
      replaceEvent(await api.markEventSeen(id))
    } catch (error) {
      console.error('Error marking event as seen:', error)
    }
  }, [replaceEvent])

  const handleRemoveEvent = useCallback(async (id) => {
    try {
      const event = await api.rejectEvent(id)
      setEvents(prev => prev.filter(e => e.id !== id))
      setRejectedEvents(prev => [event, ...prev.filter(e => e.id !== id)])
    } catch (error) {
      console.error('Error removing event:', error)
      alert('Failed to remove event. Please try again.')
    }
  }, [])

  // The owner likes the event, or does not: it stays in the list, marked, and
  // the two exclude each other (the server clears the other one).
  // The handlers throw on failure so the pop-up can show the server's message.
  const handleEventInterested = useCallback(async (id, { note }) => {
    replaceEvent(await api.markEventInterested(id, { note }))
  }, [replaceEvent])

  const handleEventInterestCleared = useCallback(async (id) => {
    replaceEvent(await api.clearEventInterested(id))
  }, [replaceEvent])

  const handleEventNotInterested = useCallback(async (id, { reasons, note }) => {
    replaceEvent(await api.markEventNotInterested(id, { reasons, note }))
  }, [replaceEvent])

  const handleEventNotInterestedCleared = useCallback(async (id) => {
    replaceEvent(await api.clearEventNotInterested(id))
  }, [replaceEvent])

  const handleRestoreEvent = useCallback(async (id) => {
    try {
      const event = await api.restoreEvent(id)
      setRejectedEvents(prev => prev.filter(e => e.id !== id))
      setEvents(prev => [event, ...prev.filter(e => e.id !== id)])
    } catch (error) {
      console.error('Error restoring event:', error)
      alert('Failed to restore event. Please try again.')
    }
  }, [])

  // The note dialog is shared with places; it only needs a name and a note.
  const sourceNoteTarget = useMemo(() => {
    const source = sourceNoteId != null ? sources.find(s => s.id === sourceNoteId) : null
    return source ? { shortName: source.name, url: source.url, userComment: source.userComment } : null
  }, [sourceNoteId, sources])

  const linkNoteTarget = useMemo(() => {
    const link = linkNoteId != null ? links.find(l => l.id === linkNoteId) : null
    return link ? { shortName: link.name, url: link.url, userComment: link.userComment } : null
  }, [linkNoteId, links])

  const noteModalActivity = useMemo(
    () => (noteModalId != null ? activities.find(a => a.id === noteModalId) : null) || null,
    [noteModalId, activities]
  )

  const handleOpenNote = useCallback((activity) => {
    setNoteModalId(activity.id)
  }, [])

  const handleCloseNote = useCallback(() => {
    setNoteModalId(null)
  }, [])

  const nameModalActivity = useMemo(
    () => (nameModalId != null ? activities.find(a => a.id === nameModalId) : null) || null,
    [nameModalId, activities]
  )

  const handleOpenName = useCallback((activity) => {
    setNameModalId(activity.id)
  }, [])

  const handleCloseName = useCallback(() => {
    setNameModalId(null)
  }, [])

  const detailsModalActivity = useMemo(
    () => (detailsModalId != null ? activities.find(a => a.id === detailsModalId) : null) || null,
    [detailsModalId, activities]
  )

  const handleOpenDetails = useCallback((activity) => {
    setDetailsModalId(activity.id)
  }, [])

  const handleCloseDetails = useCallback(() => {
    setDetailsModalId(null)
  }, [])

  const handleNameChange = useCallback(async (id, name) => {
    try {
      replacePlace(await api.updatePlace(id, { shortName: name }, 'Failed to update name'))
    } catch (error) {
      console.error('Error updating name:', error)
    }
  }, [replacePlace])

  // Throws on failure so the form that called it can show the server's message.
  const handleMapsLinkChange = useCallback(async (id, googleMapsLink) => {
    replacePlace(await api.updatePlace(id, { googleMapsLink }, 'Failed to save Google Maps link.'))
  }, [replacePlace])

  // Every analysed field may have changed, so the whole row is replaced.
  const handleReanalyse = useCallback(async (id) => {
    replacePlace(await api.reanalysePlace(id))
  }, [replacePlace])

  const handleAddActivity = useCallback(async ({ url, googleMapsLink }) => {
    const body = {}
    if (url) body.url = url
    if (googleMapsLink) body.googleMapsLink = googleMapsLink

    const place = await api.createPlace(body)
    // Adding a URL that was removed earlier restores it, so it may have to
    // leave the "Removed" list.
    setRejected(prev => prev.filter(a => a.id !== place.id))
    setActivities(prev => [place, ...prev.filter(a => a.id !== place.id)])
  }, [])

  // Escape closes what is open on top of the page, and nothing else. Only when
  // nothing is open does it reset the filters and focus the search.
  useEffect(() => {
    // Looked up before the key reaches the pop-up's own handler (capture), as
    // that one may have removed the pop-up by the time the reset below runs.
    let popupWasOpen = false
    const notePopup = (e) => {
      if (e.key === 'Escape') popupWasOpen = !!document.querySelector(POPUP_SELECTOR)
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (popupWasOpen) return
        // Don't trigger if user is in an input/textarea (let them handle it first)
        const activeEl = document.activeElement
        if (activeEl?.tagName === 'INPUT' || activeEl?.tagName === 'TEXTAREA') {
          activeEl.blur()
          return
        }
        
        // Reset filters and focus search. The Places / Events / Sources /
        // Useful links choice stays as it is.
        setStarFilter('all')
        setWhenFilter('all')
        setPlaceFilter(ALL_PLACES)
        setCategoryFilter('all')
        setPlaceSort(DEFAULT_SORT)
        setSearchQuery('')
        searchInputRef.current?.focus()
      }
    }
    
    window.addEventListener('keydown', notePopup, true)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', notePopup, true)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  // Show loading state
  if (isLoading) {
    return (
      <div className="app-layout">
        <aside className="sidebar"></aside>
        <main className="main-content">
          <header className="header">
            <h1>🎨 Kinder Activities</h1>
            <p>Discover fun activities for kids and families</p>
          </header>
          <LoadingSpinner />
        </main>
      </div>
    )
  }

  // Show error state
  if (error) {
    return (
      <div className="app-layout">
        <aside className="sidebar"></aside>
        <main className="main-content">
          <header className="header">
            <h1>🎨 Kinder Activities</h1>
            <p>Discover fun activities for kids and families</p>
          </header>
          <ErrorMessage message={error} onRetry={fetchActivities} />
        </main>
      </div>
    )
  }

  const restoreHandlers = {
    place: handleRestore, event: handleRestoreEvent, source: handleRestoreSource, link: handleRestoreLink,
  }

  const placesList = (
    <div className="activities-list">
      {filteredActivities.map((activity) => (
        <ActivityCard
          key={activity.id}
          activity={activity}
          onRatingChange={handleRatingChange}
          onRemove={handleRemove}
          onCategoryChange={handleCategoryChange}
          onVisitedChange={handleVisitedChange}
          onMoveToSources={handleMoveToSources}
          onMoveToLinks={handleMovePlaceToLinks}
          onOpenNote={handleOpenNote}
          onOpenName={handleOpenName}
          onOpenDetails={handleOpenDetails}
          allCategories={allCategories}
        />
      ))}
    </div>
  )

  const renderEventList = (items) => (
    <div className="activities-list">
      {items.map(({ event, status }) => (
        <EventCard
          key={event.id}
          event={event}
          status={status}
          today={today}
          onRemove={handleRemoveEvent}
          onInterested={(e) => setInterestedEventId(e.id)}
          onNotInterested={(e) => setNotInterestedEventId(e.id)}
          onSeen={handleEventSeen}
        />
      ))}
    </div>
  )
  // A search shows every matching event, whatever the "when" filter says.
  const eventsList = renderEventList(filteredEvents)

  const sourcesList = (
    <div className="activities-list">
      {filteredSources.map((source) => (
        <SourceCard
          key={source.id}
          source={source}
          onRatingChange={handleSourceRatingChange}
          onOpenNote={(src) => setSourceNoteId(src.id)}
          moves={[
            { label: '📍 Move to places', title: 'This is a real place, not a source', onMove: handleMoveToPlaces },
            { label: '🔗 Move to useful links', title: 'Worth bookmarking, but not read for places and events', onMove: handleMoveSourceToLinks },
          ]}
          onRemove={handleRemoveSource}
        />
      ))}
    </div>
  )

  const linksList = (
    <div className="activities-list">
      {filteredLinks.map((link) => (
        <SourceCard
          key={link.id}
          source={link}
          onRatingChange={handleLinkRatingChange}
          onOpenNote={(l) => setLinkNoteId(l.id)}
          moves={[
            { label: '📑 Move to sources', title: 'This page should be read for places and events', onMove: handleMoveLinkToSources },
          ]}
          onRemove={handleRemoveLink}
        />
      ))}
    </div>
  )

  return (
    <div className="app-layout">
      {/* Mobile menu overlay */}
      <div 
        className={`sidebar-overlay ${isMobileMenuOpen ? 'visible' : ''}`}
        onClick={() => setIsMobileMenuOpen(false)}
      />
      
      {/* Swipe indicator for mobile */}
      <div className="swipe-indicator" />
      
      {/* Sidebar with search and filters */}
      <aside
        ref={sidebarRef}
        className={`sidebar ${isMobileMenuOpen ? 'open' : ''} ${sidebarDragX !== null ? 'dragging' : ''}`}
        style={getSidebarStyle()}
      >
        <div className="sidebar-add">
          <button
            type="button"
            className="sidebar-add__btn"
            onClick={() => { setAddModalOpen(true); setIsMobileMenuOpen(false) }}
          >
            ➕ Add activity
          </button>
        </div>

        <div className="sidebar-screen-switch" role="tablist" aria-label="View mode">
          <button
            type="button"
            role="tab"
            aria-selected={currentScreen === 'list'}
            className={`sidebar-screen-switch__btn ${currentScreen === 'list' ? 'active' : ''}`}
            onClick={() => { setCurrentScreen('list'); setIsMobileMenuOpen(false) }}
          >
            📋 List
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={currentScreen === 'map'}
            className={`sidebar-screen-switch__btn ${currentScreen === 'map' ? 'active' : ''}`}
            onClick={() => { setCurrentScreen('map'); setIsMobileMenuOpen(false) }}
          >
            🗺️ Map
          </button>
        </div>

        <div className="search-container">
          <span className="search-icon">🔍</span>
          <input
            ref={searchInputRef}
            type="text"
            className="search-input"
            placeholder="Search activities..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button 
              className="search-clear" 
              onClick={() => setSearchQuery('')}
            >
              ✕
            </button>
          )}
        </div>
        
        <nav className="sidebar-types" aria-label="What to show">
          {TYPE_VIEWS.map(({ id, icon, label, hint }) => (
            <button
              key={id}
              className={`sidebar-type-btn ${view === id && !searching ? 'active' : ''}`}
              onClick={() => {
                setView(id)
                // Places and Events also filter the map; sources and links
                // have no location, so they are always shown as a list.
                if (id === 'sources' || id === 'links') setCurrentScreen('list')
                setIsMobileMenuOpen(false)
              }}
              title={hint}
            >
              <span className="sidebar-type-btn__icon" aria-hidden="true">{icon}</span>
              <span className="sidebar-type-btn__label">{label}</span>
              <span className="sidebar-type-btn__count">{typeCounts[id]}</span>
            </button>
          ))}
        </nav>

        {/* Events are not rated, so the rating filter does not apply to them. */}
        {(searching || view !== 'events') && (
        <div className="sidebar-stars" role="group" aria-label="Фильтр по оценке">
          {STAR_FILTERS.map(({ id, label }) => (
            <button
              key={id}
              className={`sidebar-filter-btn ${starFilter === id ? 'active' : ''}`}
              onClick={() => {
                setStarFilter(id)
                setIsMobileMenuOpen(false)
              }}
            >
              {label}
            </button>
          ))}
        </div>
        )}

        {/* Only places have a category, and a search looks through all of them. */}
        {view === 'places' && !searching && categories.length > 0 && (
          <div className="sidebar-categories" role="group" aria-label="Фильтр по категории">
            {[{ category: 'all', count: categoriesShown.length }, ...categories].map(({ category, count }) => (
              <button
                key={category}
                type="button"
                className={`sidebar-filter-btn ${categoryFilter === category ? 'active' : ''}`}
                aria-pressed={categoryFilter === category}
                onClick={() => {
                  setCategoryFilter(categoryFilter === category ? 'all' : category)
                  setIsMobileMenuOpen(false)
                }}
              >
                {category === 'all' ? 'Все категории' : categoryLabel(category)}
                <span className="sidebar-filter-btn__count">{count}</span>
              </button>
            ))}
          </div>
        )}

        {(removedCount > 0 || showingRejected) && (
          <div className="sidebar-toggles">
            <button
              className={`sidebar-toggle-btn ${showingRejected ? 'active' : ''}`}
              onClick={() => {
                setView('rejected')
                setCurrentScreen('list')
                setIsMobileMenuOpen(false)
              }}
              title="What you removed. It stays on record so it is not suggested again."
            >
              🗑️ Removed ({removedCount})
            </button>
          </div>
        )}
      </aside>
      
      {/* Main content */}
      <main className={`main-content ${currentScreen === 'map' ? 'main-content--map' : ''}`}>
        {currentScreen === 'map' ? (
          <MapScreen
            activities={mapItems}
            extractCoords={extractMapsCoords}
          />
        ) : (
          <>
            <header className="header">
              <h1>🎨 Kinder Activities</h1>
              <p>Discover fun activities for kids and families</p>
            </header>

            <div className="stats">
              <div className="stat-item">
                <div className="stat-number">{activities.length}</div>
                <div className="stat-label">Places</div>
              </div>
              <div className="stat-item">
                <div className="stat-number">{liveEvents.length}</div>
                <div className="stat-label">Events</div>
              </div>
              <div className="stat-item">
                <div className="stat-number">{sources.length}</div>
                <div className="stat-label">Sources</div>
              </div>
              <div className="stat-item">
                <div className="stat-number">{links.length}</div>
                <div className="stat-label">Useful links</div>
              </div>
            </div>

            {searching ? (
              // A search looks through all four types at once.
              foundCount > 0 ? (
                <>
                  {typeCounts.places > 0 && (
                    <section>
                      <h2 className="list-section-title">📍 Places ({typeCounts.places})</h2>
                      {placesList}
                    </section>
                  )}
                  {typeCounts.events > 0 && (
                    <section>
                      <h2 className="list-section-title">📅 Events ({typeCounts.events})</h2>
                      {eventsList}
                    </section>
                  )}
                  {typeCounts.sources > 0 && (
                    <section>
                      <h2 className="list-section-title">📑 Sources ({typeCounts.sources})</h2>
                      {sourcesList}
                    </section>
                  )}
                  {typeCounts.links > 0 && (
                    <section>
                      <h2 className="list-section-title">🔗 Useful links ({typeCounts.links})</h2>
                      {linksList}
                    </section>
                  )}
                </>
              ) : (
                <div className="empty-state">
                  <div className="icon">🔍</div>
                  <p>Nothing found in places, events, sources or useful links</p>
                  <p>Try a different search term</p>
                </div>
              )
            ) : showingRejected ? (
              filteredRejected.length > 0 ? (
                <div className="activities-list">
                  {filteredRejected.map(({ kind, item }) => (
                    <RejectedCard
                      key={`${kind}:${item.id}`}
                      item={item}
                      kind={kind}
                      onRestore={restoreHandlers[kind]}
                    />
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="icon">🗑️</div>
                  <p>Nothing removed</p>
                </div>
              )
            ) : view === 'events' ? (
              <>
                <EventCalendar events={calendarEvents} today={today} />

                <div className="when-filters" role="group" aria-label="Фильтр событий">
                  {[...WHEN_FILTERS, MARKED_FILTER, JUDGED_FILTER].map(({ id, label, hint }) => (
                    <button
                      key={id}
                      className={`when-filter ${whenFilter === id ? 'active' : ''}`}
                      onClick={() => setWhenFilter(id)}
                      title={hint}
                    >
                      {label}
                      <span className="when-filter__count">{whenCounts[id]}</span>
                    </button>
                  ))}
                </div>

                {listedEvents.length > 0 ? renderEventList(listedEvents) : (
                  <div className="empty-state">
                    <div className="icon">📅</div>
                    <p>{showingMarked
                      ? 'No marked events'
                      : showingJudged
                        ? 'The judge has marked nothing out'
                      : liveEvents.length > 0 ? 'No events match this filter' : 'No events yet'}</p>
                  </div>
                )}
              </>
            ) : view === 'sources' ? (
              typeCounts.sources > 0 ? sourcesList : (
                <div className="empty-state">
                  <div className="icon">📑</div>
                  <p>{sources.length > 0 ? 'No sources match this filter' : 'No sources yet'}</p>
                </div>
              )
            ) : view === 'links' ? (
              <>
                <div className="list-actions">
                  <button type="button" className="list-actions__btn" onClick={() => setAddLinkOpen(true)}>
                    ➕ Add link
                  </button>
                </div>
                {typeCounts.links > 0 ? linksList : (
                  <div className="empty-state">
                    <div className="icon">🔗</div>
                    <p>{links.length > 0 ? 'No links match this filter' : 'No useful links yet'}</p>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="when-filters" role="group" aria-label="Фильтр мест">
                  <button
                    type="button"
                    aria-pressed={isAllPlaces(placeFilter)}
                    className={`when-filter ${isAllPlaces(placeFilter) ? 'active' : ''}`}
                    onClick={() => setPlaceFilter(ALL_PLACES)}
                    title="Все места: близкие и далёкие, посещённые и нет"
                  >
                    Все
                    <span className="when-filter__count">{placeCounts.all}</span>
                  </button>
                  {PLACE_FILTER_BUTTONS.map(({ id, label, hint }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={isChoiceOn(placeFilter, id)}
                      className={`when-filter ${isChoiceOn(placeFilter, id) ? 'active' : ''}`}
                      onClick={() => setPlaceFilter(toggleChoice(placeFilter, id))}
                      title={hint}
                    >
                      {label}
                      <span className="when-filter__count">{placeCounts[id]}</span>
                    </button>
                  ))}
                </div>
                <div className="place-sort" role="group" aria-label="Сортировка мест">
                  <span className="place-sort__label">Сортировка:</span>
                  {PLACE_SORT_BUTTONS.map(({ id, label, hint }) => {
                    const on = placeSort.by === id
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        className={`place-sort__btn ${on ? 'active' : ''}`}
                        onClick={() => setPlaceSort(pressSort(placeSort, id))}
                        title={on ? 'Нажмите ещё раз, чтобы перевернуть порядок' : hint}
                      >
                        {label}{on && (isAscending(placeSort) ? ' ↑' : ' ↓')}
                      </button>
                    )
                  })}
                </div>
                {typeCounts.places > 0 ? placesList : (
                  <div className="empty-state">
                    <div className="icon">📍</div>
                    <p>{activities.length > 0 ? 'No places match these filters' : 'No places yet'}</p>
                  </div>
                )}
              </>
            )}
          </>
        )}
      </main>

      <NoteModal
        key={noteModalId != null ? `note:${noteModalId}` : 'note:closed'}
        activity={noteModalActivity}
        onSave={(text) => {
          if (noteModalActivity) {
            handleCommentChange(noteModalActivity.id, text)
          }
        }}
        onClose={handleCloseNote}
      />

      <NoteModal
        key={sourceNoteId != null ? `source-note:${sourceNoteId}` : 'source-note:closed'}
        activity={sourceNoteTarget}
        onSave={(text) => {
          if (sourceNoteId != null) handleSourceCommentChange(sourceNoteId, text)
        }}
        onClose={() => setSourceNoteId(null)}
      />

      <NoteModal
        key={linkNoteId != null ? `link-note:${linkNoteId}` : 'link-note:closed'}
        activity={linkNoteTarget}
        onSave={(text) => {
          if (linkNoteId != null) handleLinkCommentChange(linkNoteId, text)
        }}
        onClose={() => setLinkNoteId(null)}
      />

      <NameModal
        key={nameModalId != null ? `name:${nameModalId}` : 'name:closed'}
        activity={nameModalActivity}
        onSave={(name) => {
          if (nameModalActivity) {
            handleNameChange(nameModalActivity.id, name)
          }
        }}
        onClose={handleCloseName}
      />

      <DetailsModal
        key={detailsModalId != null ? `details:${detailsModalId}` : 'details:closed'}
        activity={detailsModalActivity}
        onClose={handleCloseDetails}
        onSaveMapsLink={handleMapsLinkChange}
        onReanalyse={handleReanalyse}
      />

      {interestedEventId != null && (() => {
        const target = events.find(e => e.id === interestedEventId)
        return target ? (
          <InterestedModal
            key={`interested:${interestedEventId}`}
            event={target}
            onSubmit={(answer) => handleEventInterested(target.id, answer)}
            onClear={() => handleEventInterestCleared(target.id)}
            onClose={() => setInterestedEventId(null)}
          />
        ) : null
      })()}

      {notInterestedEventId != null && (() => {
        const target = events.find(e => e.id === notInterestedEventId)
        return target ? (
          <NotInterestedModal
            key={`not-interested:${notInterestedEventId}`}
            event={target}
            onSubmit={(answer) => handleEventNotInterested(target.id, answer)}
            onClear={() => handleEventNotInterestedCleared(target.id)}
            onClose={() => setNotInterestedEventId(null)}
          />
        ) : null
      })()}

      {addModalOpen && (
        <AddActivityModal
          onSave={handleAddActivity}
          onClose={() => setAddModalOpen(false)}
        />
      )}

      {addLinkOpen && (
        <AddLinkModal
          onSave={handleAddLink}
          onClose={() => setAddLinkOpen(false)}
        />
      )}
    </div>
  )
}

export default App
