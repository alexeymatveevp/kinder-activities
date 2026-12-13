// The housekeeping rule for events: which ones may be deleted. Pure functions,
// no database, tested in pastEvents.test.js.
//
// "Over" is decided by timeStatus() from the frontend, so the list in the app
// and this job always agree: an event the app has stopped showing is the only
// kind this job can touch. Seasons that repeat every year are rolled forward by
// timeStatus() and never end.

import { timeStatus } from '../src/timeStatus.js'

// Why an event that is long over is still kept, or null when nothing speaks
// for keeping it. Everything here is the owner's own judgement, which is the
// point of keeping the row.
export function keepReason(event) {
  if (event.notInterested) return 'not interested'
  if (event.interested) return 'interested'
  if (event.userRating != null) return 'rated'
  if (event.userComment && event.userComment.trim()) return 'has a note'
  return null
}

// Splits the events that are over on `today` (their last day was yesterday or
// earlier) into those that may be deleted (`remove`) and those spared because
// the owner left a mark on them (`spared`, each with its reason). There is no
// grace period: the owner has no use for an event once it is over (decided on
// 2026-12-13). The spared ones stay for history; the app lists them only
// under the Past filter.
export function findPastEvents(events, today) {
  const remove = []
  const spared = []
  for (const event of events) {
    const status = timeStatus(event, today)
    if (status.phase !== 'ended') continue
    const reason = keepReason(event)
    if (reason) spared.push({ event, reason })
    else remove.push(event)
  }
  return { remove, spared }
}
