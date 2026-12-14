import process from 'node:process';
import pg from 'pg';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, '..');

// A DATABASE_URL already present in the environment wins over .env, so tests
// can point at a throwaway database from the command line.
dotenv.config({ path: path.join(REPO_ROOT, '.env') });

const { Pool } = pg;

// Return DATE columns as plain 'YYYY-MM-DD' strings. The default parser builds
// a JS Date at local midnight, which shifts by a day once serialised to JSON
// in a time zone ahead of UTC. 1082 is DATE, 1182 is DATE[].
pg.types.setTypeParser(1082, (value) => value);
pg.types.setTypeParser(1182, (value) => (value.length <= 2 ? [] : value.slice(1, -1).split(',')));

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error(
    'DATABASE_URL is not set. Add it to .env (e.g. ' +
    'postgresql://user:pass@localhost:5432/kinder_activities).'
  );
}

const pool = new Pool({ connectionString: DATABASE_URL });

// The schema is owned by db/migrations (applied by migrate.js before the API
// listens). Identifiers stay camelCase, double-quoted everywhere, matching the
// JSON shape served to the frontend.
const TABLE = 'places';

// Fields the user may change through the API, mapped to how each is cleaned.
const PATCHABLE = {
  userRating: (v) => (v == null ? null : Number(v)),
  category: (v) => v,
  shortName: (v) => v,
  userComment: (v) => v,
  googleMapsLink: (v) => v,
  visited: (v) => v === true,
};

// Calendar date in the owner's time zone, so "today" doesn't flip at 01:00.
export function todayISO() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date());
}

function rowToPlace(row) {
  if (!row || row.id == null) return null;

  const place = {
    id: row.id,
    url: row.url || null,
    shortName: row.shortName || '',
    alive: row.alive === true,
    status: row.status || 'active',
    createdAt: row.createdAt || '',
    lastUpdated: row.lastUpdated || '',
  };

  for (const field of [
    'category', 'openHours', 'address', 'googleMapsLink', 'description',
    'userComment', 'price', 'ageNote', 'indoorOutdoor', 'bookingNote',
    'checkedAt', 'rejectedAt',
  ]) {
    if (row[field]) place[field] = row[field];
  }
  for (const field of ['userRating', 'drivingMinutes', 'transitMinutes', 'distanceKm', 'ageMin']) {
    if (row[field] != null) place[field] = row[field];
  }
  if (row.watched === true) place.watched = true;
  if (row.visited === true) place.visited = true;
  if (row.services) {
    try {
      place.services = JSON.parse(row.services);
    } catch {
      place.services = row.services.split(',').map((s) => s.trim());
    }
  }

  return place;
}

export async function listPlaces({ status = 'active' } = {}) {
  const { rows } = await pool.query(
    `SELECT * FROM ${TABLE} WHERE "status" = $1`,
    [status],
  );
  return rows.map(rowToPlace).filter(Boolean);
}

export async function getPlaceById(id) {
  const { rows } = await pool.query(`SELECT * FROM ${TABLE} WHERE "id" = $1`, [id]);
  return rows.length ? rowToPlace(rows[0]) : null;
}

// Finds a place by URL regardless of status, treating http/https, "www." and
// trailing-slash variants as the same URL (see url_key in the migrations).
export async function getPlaceByUrl(url) {
  const { rows } = await pool.query(
    `SELECT * FROM ${TABLE} WHERE url_key("url") = url_key($1)`,
    [url],
  );
  return rows.length ? rowToPlace(rows[0]) : null;
}

// Finds a map-only place (one without a website) by its Google Maps link.
export async function getPlaceByMapsLink(link) {
  const { rows } = await pool.query(
    `SELECT * FROM ${TABLE} WHERE "url" IS NULL AND "googleMapsLink" = $1`,
    [link],
  );
  return rows.length ? rowToPlace(rows[0]) : null;
}

// Applies a partial update of user-editable fields and bumps lastUpdated, so
// the most recently touched rows sort first.
export async function updatePlace(id, patch) {
  const sets = [];
  const params = [];
  for (const [field, clean] of Object.entries(PATCHABLE)) {
    if (!(field in patch)) continue;
    params.push(clean(patch[field]));
    sets.push(`"${field}" = $${params.length}`);
  }
  if (sets.length === 0) return getPlaceById(id);

  params.push(todayISO());
  sets.push(`"lastUpdated" = $${params.length}`);
  params.push(id);

  const { rows } = await pool.query(
    `UPDATE ${TABLE} SET ${sets.join(', ')} WHERE "id" = $${params.length} RETURNING *`,
    params,
  );
  return rows.length ? rowToPlace(rows[0]) : null;
}

// "Delete" keeps the row so research never proposes it again.
export async function rejectPlace(id) {
  const { rows } = await pool.query(
    `UPDATE ${TABLE} SET "status" = 'rejected', "rejectedAt" = $1 WHERE "id" = $2 RETURNING *`,
    [todayISO(), id],
  );
  return rows.length ? rowToPlace(rows[0]) : null;
}

export async function restorePlace(id) {
  const today = todayISO();
  const { rows } = await pool.query(
    `UPDATE ${TABLE}
        SET "status" = 'active', "rejectedAt" = NULL, "lastUpdated" = $1
      WHERE "id" = $2 RETURNING *`,
    [today, id],
  );
  return rows.length ? rowToPlace(rows[0]) : null;
}

// Inserts a place that needs no crawl (a bare Google Maps link, no website).
export async function insertPlace({ url = null, shortName, googleMapsLink }) {
  const today = todayISO();
  const { rows } = await pool.query(
    `INSERT INTO ${TABLE} ("url", "shortName", "alive", "createdAt", "lastUpdated", "googleMapsLink")
     VALUES ($1, $2, TRUE, $3, $3, $4) RETURNING *`,
    [url, shortName || '', today, googleMapsLink ?? null],
  );
  return rowToPlace(rows[0]);
}

// ---------------------------------------------------------------------------
// Sources: pages that are read to find places and events (calendars, blogs,
// aggregators). They are not places and never appear on the map.
// ---------------------------------------------------------------------------

const SOURCE_PATCHABLE = {
  userRating: (v) => (v == null ? null : Number(v)),
  userComment: (v) => v,
  name: (v) => v,
};

function rowToSource(row) {
  if (!row || row.id == null) return null;
  const source = {
    id: row.id,
    url: row.url,
    name: row.name || '',
    status: row.status || 'active',
    createdAt: row.createdAt || '',
    lastUpdated: row.lastUpdated || '',
  };
  if (row.userRating != null) source.userRating = row.userRating;
  if (row.userComment) source.userComment = row.userComment;
  if (row.placeId != null) source.placeId = row.placeId;
  if (row.rejectedAt) source.rejectedAt = row.rejectedAt;
  return source;
}

export async function listSources({ status = 'active' } = {}) {
  const { rows } = await pool.query('SELECT * FROM sources WHERE "status" = $1', [status]);
  return rows.map(rowToSource).filter(Boolean);
}

export async function getSourceByUrl(url) {
  const { rows } = await pool.query(
    'SELECT * FROM sources WHERE url_key("url") = url_key($1)',
    [url],
  );
  return rows.length ? rowToSource(rows[0]) : null;
}

export async function updateSource(id, patch) {
  const sets = [];
  const params = [];
  for (const [field, clean] of Object.entries(SOURCE_PATCHABLE)) {
    if (!(field in patch)) continue;
    params.push(clean(patch[field]));
    sets.push(`"${field}" = $${params.length}`);
  }
  params.push(todayISO());
  sets.push(`"lastUpdated" = $${params.length}`);
  params.push(id);
  const { rows } = await pool.query(
    `UPDATE sources SET ${sets.join(', ')} WHERE "id" = $${params.length} RETURNING *`,
    params,
  );
  return rows.length ? rowToSource(rows[0]) : null;
}

export async function setSourceStatus(id, status) {
  const { rows } = await pool.query(
    `UPDATE sources SET "status" = $1, "rejectedAt" = $2 WHERE "id" = $3 RETURNING *`,
    [status, status === 'rejected' ? todayISO() : null, id],
  );
  return rows.length ? rowToSource(rows[0]) : null;
}

// Runs `work(client)` inside one transaction.
async function inTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// Moves a place to `sources` or `links`. Its rating and note travel with it;
// the analysed place facts are dropped. Returns the inserted row, or null if
// the place doesn't exist or has no website.
async function movePlaceTo(table, id) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(`SELECT * FROM ${TABLE} WHERE "id" = $1 FOR UPDATE`, [id]);
    const place = rows[0];
    if (!place || !place.url) return null;
    const inserted = await client.query(
      `INSERT INTO ${table} ("url", "name", "userRating", "userComment", "createdAt", "lastUpdated")
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [place.url, place.shortName || '', place.userRating, place.userComment,
        place.createdAt || todayISO(), todayISO()],
    );
    await client.query(`DELETE FROM ${TABLE} WHERE "id" = $1`, [id]);
    return inserted.rows[0];
  });
}

// The place turned out to be an aggregator or an article.
export async function convertPlaceToSource(id) {
  return rowToSource(await movePlaceTo('sources', id));
}

// The place is a page worth bookmarking, not somewhere to go.
export async function convertPlaceToLink(id) {
  return rowToLink(await movePlaceTo('links', id));
}

// The reverse: a source that is really a place. It arrives with only its
// name, rating and note; Reanalyse fills in the rest.
export async function convertSourceToPlace(id) {
  return inTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM sources WHERE "id" = $1 FOR UPDATE', [id]);
    const source = rows[0];
    if (!source) return null;
    const inserted = await client.query(
      `INSERT INTO ${TABLE} ("url", "shortName", "alive", "userRating", "userComment", "createdAt", "lastUpdated")
       VALUES ($1, $2, TRUE, $3, $4, $5, $6) RETURNING *`,
      [source.url, source.name || '', source.userRating, source.userComment,
        source.createdAt || todayISO(), todayISO()],
    );
    await client.query('DELETE FROM sources WHERE "id" = $1', [id]);
    return rowToPlace(inserted.rows[0]);
  });
}

// ---------------------------------------------------------------------------
// Useful links: pages worth keeping bookmarked. Not a place, not an event,
// and not read to find places or events. Same shape as a source, without a
// link to a place.
// ---------------------------------------------------------------------------

function rowToLink(row) {
  if (!row || row.id == null) return null;
  const link = {
    id: row.id,
    url: row.url,
    name: row.name || '',
    status: row.status || 'active',
    createdAt: row.createdAt || '',
    lastUpdated: row.lastUpdated || '',
  };
  if (row.userRating != null) link.userRating = row.userRating;
  if (row.userComment) link.userComment = row.userComment;
  if (row.rejectedAt) link.rejectedAt = row.rejectedAt;
  return link;
}

export async function listLinks({ status = 'active' } = {}) {
  const { rows } = await pool.query('SELECT * FROM links WHERE "status" = $1', [status]);
  return rows.map(rowToLink).filter(Boolean);
}

export async function getLinkByUrl(url) {
  const { rows } = await pool.query(
    'SELECT * FROM links WHERE url_key("url") = url_key($1)',
    [url],
  );
  return rows.length ? rowToLink(rows[0]) : null;
}

export async function insertLink({ url, name }) {
  const today = todayISO();
  const { rows } = await pool.query(
    `INSERT INTO links ("url", "name", "createdAt", "lastUpdated")
     VALUES ($1, $2, $3, $3) RETURNING *`,
    [url, name || '', today],
  );
  return rowToLink(rows[0]);
}

// Takes the same patch as updateSource: any of userRating, userComment, name.
export async function updateLink(id, patch) {
  const sets = [];
  const params = [];
  for (const [field, clean] of Object.entries(SOURCE_PATCHABLE)) {
    if (!(field in patch)) continue;
    params.push(clean(patch[field]));
    sets.push(`"${field}" = $${params.length}`);
  }
  params.push(todayISO());
  sets.push(`"lastUpdated" = $${params.length}`);
  params.push(id);
  const { rows } = await pool.query(
    `UPDATE links SET ${sets.join(', ')} WHERE "id" = $${params.length} RETURNING *`,
    params,
  );
  return rows.length ? rowToLink(rows[0]) : null;
}

export async function setLinkStatus(id, status) {
  const { rows } = await pool.query(
    `UPDATE links SET "status" = $1, "rejectedAt" = $2 WHERE "id" = $3 RETURNING *`,
    [status, status === 'rejected' ? todayISO() : null, id],
  );
  return rows.length ? rowToLink(rows[0]) : null;
}

// Moves a row between `sources` and `links`, keeping its name, rating and
// note. Returns the inserted row, or null if the row to move doesn't exist.
async function moveUrlRow(from, to, id) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(`SELECT * FROM ${from} WHERE "id" = $1 FOR UPDATE`, [id]);
    const row = rows[0];
    if (!row) return null;
    const inserted = await client.query(
      `INSERT INTO ${to} ("url", "name", "userRating", "userComment", "createdAt", "lastUpdated")
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [row.url, row.name || '', row.userRating, row.userComment,
        row.createdAt || todayISO(), todayISO()],
    );
    await client.query(`DELETE FROM ${from} WHERE "id" = $1`, [id]);
    return inserted.rows[0];
  });
}

// A source that is only worth bookmarking, not reading for findings.
export async function convertSourceToLink(id) {
  return rowToLink(await moveUrlRow('sources', 'links', id));
}

// The reverse: a link that should be read for places and events.
export async function convertLinkToSource(id) {
  return rowToSource(await moveUrlRow('links', 'sources', id));
}

// ---------------------------------------------------------------------------
// Events: anything with a time frame. An event may belong to a place or stand
// alone; a place's season is an event with kind = 'season'.
// ---------------------------------------------------------------------------

// Every column a caller may set, in the order used for inserts.
export const EVENT_FIELDS = [
  'placeId', 'kind', 'title', 'description', 'url', 'locationText', 'googleMapsLink',
  'startDate', 'endDate', 'startPrecision', 'endPrecision', 'dates', 'timeNote',
  'repeatsYearly', 'prepareFrom', 'prepareNote', 'ageMin', 'ageNote', 'price',
  'bookingNote', 'sourceUrls', 'checkedAt', 'userRating', 'userComment',
];

function rowToEvent(row) {
  if (!row || row.id == null) return null;
  const event = {
    id: row.id,
    placeId: row.placeId ?? null,
    kind: row.kind,
    title: row.title,
    startDate: row.startDate,
    endDate: row.endDate ?? null,
    startPrecision: row.startPrecision,
    endPrecision: row.endPrecision,
    repeatsYearly: row.repeatsYearly === true,
    status: row.status,
    createdAt: row.createdAt || '',
    lastUpdated: row.lastUpdated || '',
  };
  for (const field of [
    'description', 'url', 'locationText', 'googleMapsLink', 'timeNote', 'prepareFrom',
    'prepareNote', 'ageNote', 'price', 'bookingNote', 'checkedAt',
    'userComment', 'rejectedAt', 'placeName', 'seenAt',
    'judgeVerdict', 'judgeReason', 'judgedAt',
  ]) {
    if (row[field]) event[field] = row[field];
  }
  for (const field of ['ageMin', 'userRating']) {
    if (row[field] != null) event[field] = row[field];
  }
  if (row.dates && row.dates.length) event.dates = row.dates;
  if (row.interested === true) event.interested = true;
  if (row.notInterested === true) event.notInterested = true;
  if (row.notInterestedReasons && row.notInterestedReasons.length) {
    event.notInterestedReasons = row.notInterestedReasons;
  }
  // Every source page the event was found on, the most detailed first.
  if (row.sourceUrls && row.sourceUrls.length) event.sourceUrls = row.sourceUrls;
  return event;
}

const EVENT_SELECT = `
  SELECT e.*, p."shortName" AS "placeName"
    FROM events e
    LEFT JOIN ${TABLE} p ON p."id" = e."placeId"
`;

// Lists events by status. An active listing leaves out events whose place
// was removed, so removing a place hides everything that happens there.
export async function listEvents({ status = 'active', placeId = null } = {}) {
  const conditions = ['e."status" = $1'];
  const params = [status];
  if (status === 'active') conditions.push(`(p."id" IS NULL OR p."status" = 'active')`);
  if (placeId != null) {
    params.push(placeId);
    conditions.push(`e."placeId" = $${params.length}`);
  }
  const { rows } = await pool.query(
    `${EVENT_SELECT} WHERE ${conditions.join(' AND ')} ORDER BY e."startDate", e."id"`,
    params,
  );
  return rows.map(rowToEvent).filter(Boolean);
}

// Every event, whatever its status and whether or not its place was removed.
// For housekeeping, which has to see what the app's lists hide.
export async function listAllEvents() {
  const { rows } = await pool.query(`${EVENT_SELECT} ORDER BY e."id"`);
  return rows.map(rowToEvent).filter(Boolean);
}

// Deletes events for good. Only housekeeping calls this: everywhere else an
// event is removed by rejecting it.
export async function deleteEventsByIds(ids) {
  if (ids.length === 0) return 0;
  const { rowCount } = await pool.query('DELETE FROM events WHERE "id" = ANY($1::int[])', [ids]);
  return rowCount;
}

export async function getEventById(id) {
  const { rows } = await pool.query(`${EVENT_SELECT} WHERE e."id" = $1`, [id]);
  return rows.length ? rowToEvent(rows[0]) : null;
}

// The same thing found twice: same title (ignoring case), same start date,
// same place. Rejected events count, so a removed event isn't added again.
export async function findDuplicateEvent({ title, startDate, placeId }) {
  const { rows } = await pool.query(
    `${EVENT_SELECT}
      WHERE lower(e."title") = lower($1)
        AND e."startDate" = $2
        AND e."placeId" IS NOT DISTINCT FROM $3`,
    [title, startDate, placeId ?? null],
  );
  return rows.length ? rowToEvent(rows[0]) : null;
}

export async function countEventsForPlace(placeId) {
  const { rows } = await pool.query(
    'SELECT count(*)::int AS n FROM events WHERE "placeId" = $1',
    [placeId],
  );
  return rows[0].n;
}

export async function insertEvent(fields) {
  const today = todayISO();
  const columns = EVENT_FIELDS.filter((f) => f in fields);
  const params = columns.map((f) => fields[f]);
  params.push(today, today);
  const quoted = [...columns, 'createdAt', 'lastUpdated'].map((c) => `"${c}"`).join(', ');
  const placeholders = params.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await pool.query(
    `INSERT INTO events (${quoted}) VALUES (${placeholders}) RETURNING "id"`,
    params,
  );
  return getEventById(rows[0].id);
}

export async function updateEvent(id, patch) {
  const columns = EVENT_FIELDS.filter((f) => f in patch);
  const params = columns.map((f) => patch[f]);
  const sets = columns.map((f, i) => `"${f}" = $${i + 1}`);
  params.push(todayISO());
  sets.push(`"lastUpdated" = $${params.length}`);
  params.push(id);
  const { rowCount } = await pool.query(
    `UPDATE events SET ${sets.join(', ')} WHERE "id" = $${params.length}`,
    params,
  );
  return rowCount ? getEventById(id) : null;
}

// Removing keeps the event on record; restoring it also clears "not
// interested", because the owner has changed their mind.
export async function setEventStatus(id, status) {
  const { rowCount } = await pool.query(
    `UPDATE events
        SET "status" = $1,
            "rejectedAt" = $2,
            "notInterested" = CASE WHEN $1::text = 'active' THEN FALSE ELSE "notInterested" END,
            "notInterestedReasons" = CASE WHEN $1::text = 'active' THEN NULL ELSE "notInterestedReasons" END
      WHERE "id" = $3`,
    [status, status === 'rejected' ? todayISO() : null, id],
  );
  return rowCount ? getEventById(id) : null;
}

// Records that the owner is not interested in the event, with the quick-pick
// reasons (may be empty) and an optional note. The event stays in the list,
// marked; "Remove" is a separate step. A note replaces the event's note;
// without one, an existing note is left alone, unless it was written while
// the event was marked as interesting: that note says the opposite of what is
// recorded now. Asking again changes the reasons and the note.
export async function setEventNotInterested(id, { reasons = [], note = null } = {}) {
  const { rowCount } = await pool.query(
    `UPDATE events
        SET "notInterested" = TRUE,
            "notInterestedReasons" = $1::text[],
            "userComment" = COALESCE($2, CASE WHEN "interested" THEN NULL ELSE "userComment" END),
            "interested" = FALSE
      WHERE "id" = $3`,
    [reasons.length ? reasons : null, note, id],
  );
  return rowCount ? getEventById(id) : null;
}

// The owner is interested after all: the flag and the reasons and note that
// went with "not interested" are cleared. Nothing else changes.
export async function clearEventNotInterested(id) {
  const { rowCount } = await pool.query(
    `UPDATE events
        SET "notInterested" = FALSE, "notInterestedReasons" = NULL, "userComment" = NULL
      WHERE "id" = $1`,
    [id],
  );
  return rowCount ? getEventById(id) : null;
}

// Records that the owner is interested in the event, with an optional note
// (a note replaces the event's note; without one an existing note stays,
// unless it came with "not interested"). Asking again changes the note. The
// event stays in the list. Interest and "not interested" exclude each other.
export async function setEventInterested(id, { note = null } = {}) {
  const { rowCount } = await pool.query(
    `UPDATE events
        SET "interested" = TRUE,
            "userComment" = COALESCE($1, CASE WHEN "notInterested" THEN NULL ELSE "userComment" END),
            "notInterested" = FALSE, "notInterestedReasons" = NULL
      WHERE "id" = $2`,
    [note, id],
  );
  return rowCount ? getEventById(id) : null;
}

// The owner is no longer interested after all: the flag and the note that
// went with it are cleared. This is not "not interested"; nothing is
// recorded against the event.
export async function clearEventInterested(id) {
  const { rowCount } = await pool.query(
    'UPDATE events SET "interested" = FALSE, "userComment" = NULL WHERE "id" = $1',
    [id],
  );
  return rowCount ? getEventById(id) : null;
}

// Records the judge's verdict on an event: 'keep' or 'out' against the
// owner's taste (TASTE.md), with a one-sentence reason and the day. Only the
// judge's own columns change, not "lastUpdated": the event itself did not.
// A null verdict clears it, so the event is judged again on the next run.
export async function setEventJudgement(id, { verdict, reason = null }) {
  const { rowCount } = await pool.query(
    `UPDATE events SET "judgeVerdict" = $1, "judgeReason" = $2, "judgedAt" = $3 WHERE "id" = $4`,
    [verdict, verdict ? reason : null, verdict ? todayISO() : null, id],
  );
  return rowCount ? getEventById(id) : null;
}

// Marks an event as seen by the owner. An event without "seenAt" is new; the
// first day it was opened is kept.
export async function markEventSeen(id) {
  const { rowCount } = await pool.query(
    'UPDATE events SET "seenAt" = COALESCE("seenAt", $1) WHERE "id" = $2',
    [todayISO(), id],
  );
  return rowCount ? getEventById(id) : null;
}

export { pool };
