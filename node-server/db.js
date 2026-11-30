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

// Moves a place to the sources list (it turned out to be an aggregator or an
// article). Its rating and note travel with it; the analysed place facts are
// dropped. Returns null if the place doesn't exist or has no website.
export async function convertPlaceToSource(id) {
  return inTransaction(async (client) => {
    const { rows } = await client.query(`SELECT * FROM ${TABLE} WHERE "id" = $1 FOR UPDATE`, [id]);
    const place = rows[0];
    if (!place || !place.url) return null;
    const inserted = await client.query(
      `INSERT INTO sources ("url", "name", "userRating", "userComment", "createdAt", "lastUpdated")
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [place.url, place.shortName || '', place.userRating, place.userComment,
        place.createdAt || todayISO(), todayISO()],
    );
    await client.query(`DELETE FROM ${TABLE} WHERE "id" = $1`, [id]);
    return rowToSource(inserted.rows[0]);
  });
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

export { pool };
