// Why the owner is not interested in an event: the quick buttons in the
// "Not interested" pop-up. The ids are what is stored (events."notInterestedReasons"),
// so keep an id once it has been used; change a label freely. The API accepts
// only these ids, so the stored taste data stays clean.

export const NOT_INTERESTED_REASONS = [
  { id: 'far', label: '🚗 Too far' },
  { id: 'age', label: '👶 Wrong age' },
  { id: 'timing', label: "🕐 Dates or time don't fit" },
  { id: 'not-event', label: '📢 Not really an event' },
  { id: 'details', label: '❓ Lack of details' },
]

export const NOT_INTERESTED_REASON_IDS = NOT_INTERESTED_REASONS.map((r) => r.id)

export const reasonLabel = (id) =>
  NOT_INTERESTED_REASONS.find((r) => r.id === id)?.label || id
