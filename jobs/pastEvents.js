// The housekeeping rule for events: which ones may be deleted. Pure functions,
// no database, tested in pastEvents.test.js.
//
// "Over" is decided by timeStatus() from the frontend, so the list in the app
// and this job always agree: an event the app has stopped showing is the only
// kind this job can touch. Seasons that repeat every year are rolled forward by
// timeStatus() and never end.

import { timeStatus } from '../src/timeStatus.js'
import { ownerMark } from '../src/ownerMarks.js'

// Why an event that is over is still kept, or null when nothing speaks for
// keeping it: the owner's own mark (see src/ownerMarks.js), which is the
// point of keeping the row.
export const keepReason = ownerMark

// Splits the events that are over on `today` (their last day was yesterday or
// earlier) into those that may be deleted (`remove`) and those spared because
// the owner left a mark on them (`spared`, each with its reason). There is no
// grace period: the owner has no use for an event once it is over (decided on
// 2026-12-13). The spared ones stay for history; the app lists them only
// under the Marked filter.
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
