// Whether the owner left a mark on an event: marked it interested or not
// interested, rated it, or wrote a note. Shared by the app (the Marked filter
// on the Events page) and the housekeeping job (a marked event is never
// deleted). Pure, no I/O.

// The owner's mark on an event as a short reason, or null when there is none.
export function ownerMark(event) {
  if (event.notInterested) return 'not interested'
  if (event.interested) return 'interested'
  if (event.userRating != null) return 'rated'
  if (event.userComment && event.userComment.trim()) return 'has a note'
  return null
}
