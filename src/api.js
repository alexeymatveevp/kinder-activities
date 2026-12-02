// All calls to the backend. Places are addressed by their numeric id.
//
// import.meta.env.BASE_URL is populated from vite.config's `base` and always
// has a trailing slash, so this resolves to "/api" by default or
// "/<VITE_BASE_PATH>/api" when the app is served under a sub-path.
const API_BASE = `${import.meta.env.BASE_URL}api`

async function request(path, { method = 'GET', body, fallbackError = 'Request failed.' } = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (!response.ok) {
    // Prefer the server's own message; it explains validation failures.
    let message = fallbackError
    try {
      const data = await response.json()
      if (data?.error) message = data.error
    } catch { /* not JSON: keep the fallback */ }
    throw new Error(message)
  }
  return response.json()
}

export const api = {
  // status: 'active' (the normal list) or 'rejected' (removed by the user).
  listPlaces: (status = 'active') =>
    request(`/places?status=${status}`, { fallbackError: 'Failed to load activities' }),

  // patch: any of { userRating, category, shortName, userComment, googleMapsLink }.
  updatePlace: async (id, patch, fallbackError) =>
    (await request(`/places/${id}`, { method: 'PATCH', body: patch, fallbackError })).place,

  // Removing keeps the place on record as "rejected"; restorePlace undoes it.
  rejectPlace: async (id) =>
    (await request(`/places/${id}`, { method: 'DELETE', fallbackError: 'Failed to remove activity' })).place,

  restorePlace: async (id) =>
    (await request(`/places/${id}/restore`, { method: 'POST', fallbackError: 'Failed to restore activity' })).place,

  // body: { url?, googleMapsLink? }. Runs the analyser when a url is given.
  createPlace: async (body) =>
    (await request('/places', { method: 'POST', body, fallbackError: 'Failed to create activity.' })).place,

  reanalysePlace: async (id) =>
    (await request(`/places/${id}/reanalyse`, { method: 'POST', fallbackError: 'Failed to reanalyse.' })).place,

  // A place that is really an aggregator or article. Returns the new source.
  convertPlaceToSource: async (id) =>
    (await request(`/places/${id}/convert-to-source`, { method: 'POST', fallbackError: 'Failed to move to sources.' })).source,

  // Sources: pages that are read to find places and events.
  listSources: (status = 'active') =>
    request(`/sources?status=${status}`, { fallbackError: 'Failed to load sources' }),

  // patch: any of { userRating, userComment, name }.
  updateSource: async (id, patch, fallbackError) =>
    (await request(`/sources/${id}`, { method: 'PATCH', body: patch, fallbackError })).source,

  rejectSource: async (id) =>
    (await request(`/sources/${id}`, { method: 'DELETE', fallbackError: 'Failed to remove source' })).source,

  restoreSource: async (id) =>
    (await request(`/sources/${id}/restore`, { method: 'POST', fallbackError: 'Failed to restore source' })).source,

  // A place that is really a page worth bookmarking. Returns the new useful link.
  convertPlaceToLink: async (id) =>
    (await request(`/places/${id}/convert-to-link`, { method: 'POST', fallbackError: 'Failed to move to useful links.' })).link,

  // A source that is only worth bookmarking. Returns the new useful link.
  convertSourceToLink: async (id) =>
    (await request(`/sources/${id}/convert-to-link`, { method: 'POST', fallbackError: 'Failed to move to useful links.' })).link,

  // Useful links: pages worth keeping bookmarked.
  listLinks: (status = 'active') =>
    request(`/links?status=${status}`, { fallbackError: 'Failed to load useful links' }),

  // body: { url, name? }. A link that was removed earlier is restored.
  createLink: async (body) =>
    (await request('/links', { method: 'POST', body, fallbackError: 'Failed to add the link.' })).link,

  // patch: any of { userRating, userComment, name }.
  updateLink: async (id, patch, fallbackError) =>
    (await request(`/links/${id}`, { method: 'PATCH', body: patch, fallbackError })).link,

  rejectLink: async (id) =>
    (await request(`/links/${id}`, { method: 'DELETE', fallbackError: 'Failed to remove link' })).link,

  restoreLink: async (id) =>
    (await request(`/links/${id}/restore`, { method: 'POST', fallbackError: 'Failed to restore link' })).link,

  // A link that should be read for places and events. Returns the new source.
  convertLinkToSource: async (id) =>
    (await request(`/links/${id}/convert-to-source`, { method: 'POST', fallbackError: 'Failed to move to sources.' })).source,

  // Events: one-time events and seasons, optionally linked to a place.
  listEvents: (status = 'active') =>
    request(`/events?status=${status}`, { fallbackError: 'Failed to load events' }),

  // patch: any event field, e.g. { userRating } or { userComment }.
  updateEvent: async (id, patch, fallbackError) =>
    (await request(`/events/${id}`, { method: 'PATCH', body: patch, fallbackError })).event,

  // The owner opened the event: it stops being "new".
  markEventSeen: async (id) =>
    (await request(`/events/${id}/seen`, { method: 'POST', fallbackError: 'Failed to mark the event as seen' })).event,

  rejectEvent: async (id) =>
    (await request(`/events/${id}`, { method: 'DELETE', fallbackError: 'Failed to remove event' })).event,

  // Records that the owner is not interested in the event; it stays in the list,
  // marked. body: { reasons?: [reason ids], note? }; the note is saved as the
  // event's note.
  markEventNotInterested: async (id, body = {}) =>
    (await request(`/events/${id}/not-interested`, { method: 'POST', body, fallbackError: 'Failed to mark the event as not interesting' })).event,

  // Takes it back (the flag, the reasons and the note are cleared).
  clearEventNotInterested: async (id) =>
    (await request(`/events/${id}/not-interested`, { method: 'DELETE', fallbackError: 'Failed to clear the mark' })).event,

  // The owner likes the event: it stays in the list. body: { note? }.
  // Sending it again changes the note.
  markEventInterested: async (id, body = {}) =>
    (await request(`/events/${id}/interested`, { method: 'POST', body, fallbackError: 'Failed to mark the event as interesting' })).event,

  // Takes the interest back (the flag and its note are cleared).
  clearEventInterested: async (id) =>
    (await request(`/events/${id}/interested`, { method: 'DELETE', fallbackError: 'Failed to clear the interest' })).event,

  restoreEvent: async (id) =>
    (await request(`/events/${id}/restore`, { method: 'POST', fallbackError: 'Failed to restore event' })).event,

  // A source that is really a place. Returns the new place.
  convertSourceToPlace: async (id) =>
    (await request(`/sources/${id}/convert-to-place`, { method: 'POST', fallbackError: 'Failed to move to places.' })).place,
}
