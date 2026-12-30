import express from 'express';
import cors from 'cors';
import { spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  pool,
  listPlaces,
  getPlaceById,
  getPlaceByUrl,
  getPlaceByMapsLink,
  updatePlace,
  rejectPlace,
  restorePlace,
  insertPlace,
  listSources,
  getSourceByUrl,
  updateSource,
  setSourceStatus,
  convertPlaceToSource,
  convertSourceToPlace,
  listLinks,
  getLinkByUrl,
  insertLink,
  updateLink,
  setLinkStatus,
  convertSourceToLink,
  convertLinkToSource,
  convertPlaceToLink,
  listEvents,
  getEventById,
  findDuplicateEvent,
  countEventsForPlace,
  insertEvent,
  updateEvent,
  setEventStatus,
  setEventNotInterested,
  clearEventNotInterested,
  setEventInterested,
  setEventJudgement,
  clearEventInterested,
  markEventSeen,
} from './db.js';
import { runMigrations } from './migrate.js';
import { startJobs } from '../jobs/index.js';
import { NOT_INTERESTED_REASON_IDS } from '../src/notInterestedReasons.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(__dirname, '..');
const PYTHON_BIN = path.join(REPO_ROOT, 'server', 'venv', 'bin', 'python');
const ANALYSE_SCRIPT = path.join(REPO_ROOT, 'server', 'process-one-item.py');

// The analyser script ends its output with one line carrying this prefix and
// a JSON object: { saved, placeId?, updated?, reason? }.
const RESULT_PREFIX = 'RESULT_JSON:';

const app = express();
const PORT = 3002;

// Mirrors the Python is_google_maps_url() in server/bot.py — keep in sync.
const GOOGLE_HOST_RE = /^(?:.+\.)?google\.(?:[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/;

// Mirrors the Python extract_place_name_from_maps_url() in server/bot.py.
// Pulls a human name from `/maps/place/<NAME>/...` long-form URLs; returns
// null for short links and other shapes.
function extractPlaceNameFromMapsUrl(input) {
  if (!input) return null;
  let parsed;
  try { parsed = new URL(input); }
  catch { return null; }
  const m = (parsed.pathname || '').match(/^\/maps\/place\/([^/]+)/i);
  if (!m) return null;
  // Decode + replace literal '+' with space, mirroring Python's unquote_plus.
  let name;
  try { name = decodeURIComponent(m[1].replace(/\+/g, ' ')); }
  catch { return null; }
  // Links copied from the Maps app encode twice ("&" arrives as "%2526").
  if (/%[0-9a-f]{2}/i.test(name)) {
    try { name = decodeURIComponent(name); }
    catch { /* a plain "%" in the name: keep it */ }
  }
  name = name.trim();
  return name || null;
}

function isGoogleMapsUrl(input) {
  if (!input || typeof input !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(input.trim());
  } catch {
    return false;
  }
  if (!/^https?:$/.test(parsed.protocol)) return false;
  const host = (parsed.hostname || '').toLowerCase();
  const path = (parsed.pathname || '').toLowerCase();
  if (host === 'maps.app.goo.gl') return true;
  if (host === 'goo.gl' && path.startsWith('/maps')) return true;
  if (GOOGLE_HOST_RE.test(host)) {
    if (host.split('.', 1)[0] === 'maps') return true;
    if (path.startsWith('/maps')) return true;
  }
  return false;
}

app.use(cors());
app.use(express.json());

// ---------------------------------------------------------------------------
// Shared logic
// ---------------------------------------------------------------------------

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Wraps an async handler: HttpError becomes its status, anything else a 500.
function route(label, handler) {
  return async (req, res) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error instanceof HttpError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error(`Error in ${label}:`, error);
      res.status(500).json({ error: `Failed to ${label}: ${error.message || error}` });
    }
  };
}

function parseId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid id');
  return id;
}

async function requirePlace(id) {
  const place = await getPlaceById(id);
  if (!place) throw new HttpError(404, 'Place not found');
  return place;
}

// Validates the user-editable fields present in `body` and returns a clean
// patch for updatePlace().
function cleanPatch(body) {
  const patch = {};

  if ('userRating' in body) {
    const rating = body.userRating;
    if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) {
      throw new HttpError(400, 'Rating must be between 1 and 5');
    }
    patch.userRating = rating;
  }
  if ('category' in body) {
    if (!body.category || typeof body.category !== 'string') {
      throw new HttpError(400, 'Category is required');
    }
    patch.category = body.category;
  }
  if ('shortName' in body) {
    const name = typeof body.shortName === 'string' ? body.shortName.trim() : '';
    patch.shortName = name || 'Unnamed Activity';
  }
  if ('userComment' in body) {
    const comment = typeof body.userComment === 'string' ? body.userComment.trim() : '';
    patch.userComment = comment || null;
  }
  if ('visited' in body) {
    if (typeof body.visited !== 'boolean') throw new HttpError(400, 'Visited must be true or false');
    patch.visited = body.visited;
  }
  if ('googleMapsLink' in body) {
    // Empty / null clears the link; otherwise it must be a Google Maps URL.
    const link = body.googleMapsLink == null ? '' : String(body.googleMapsLink).trim();
    if (link && !isGoogleMapsUrl(link)) {
      throw new HttpError(
        400,
        'Not a Google Maps URL. Examples: https://www.google.com/maps/...,  https://maps.app.goo.gl/...',
      );
    }
    patch.googleMapsLink = link || null;
  }

  if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to update');
  return patch;
}

// Runs the Python analyser and returns its exit code and parsed result line.
async function runAnalyser(args) {
  const child = spawn(PYTHON_BIN, [ANALYSE_SCRIPT, ...args], { cwd: REPO_ROOT, env: process.env });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString(); });

  const exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });

  let result = null;
  const line = stdout.split('\n').reverse().find((l) => l.startsWith(RESULT_PREFIX));
  if (line) {
    try { result = JSON.parse(line.slice(RESULT_PREFIX.length)); }
    catch { /* leave null */ }
  }
  const tail = (stderr || stdout || `exit ${exitCode}`).trim().slice(-400);
  return { exitCode, result, tail };
}

// Creates a place from { url?, googleMapsLink? }:
//   { url }                  -> full analyser pipeline
//   { url, googleMapsLink }  -> pipeline + attach maps link
//   { googleMapsLink }       -> maps-only entry (no crawl)
// A URL that was rejected earlier is restored instead of analysed again.
// Returns { status, place, restored }.
async function createPlace(body) {
  const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
  const rawMaps = typeof body?.googleMapsLink === 'string' ? body.googleMapsLink.trim() : '';

  if (!rawUrl && !rawMaps) {
    throw new HttpError(400, 'Provide an activity URL, a Google Maps link, or both.');
  }

  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (!/^https?:$/.test(parsed.protocol)) throw new Error('not http(s)');
    } catch {
      throw new HttpError(400, 'Activity URL must be a valid http(s) URL.');
    }
    if (isGoogleMapsUrl(rawUrl)) {
      throw new HttpError(
        400,
        'That URL looks like a Google Maps link — paste it into the Google Maps field instead.',
      );
    }
  }

  if (rawMaps && !isGoogleMapsUrl(rawMaps)) {
    throw new HttpError(
      400,
      'Google Maps field must be a Google Maps URL (e.g. https://www.google.com/maps/place/..., https://maps.app.goo.gl/...).',
    );
  }

  if (rawUrl && await getSourceByUrl(rawUrl)) {
    throw new HttpError(409, 'That URL is saved as a source. Open Sources to move it to places.');
  }
  if (rawUrl && await getLinkByUrl(rawUrl)) {
    throw new HttpError(409, 'That URL is saved as a useful link. Remove it there first if it is really a place.');
  }

  // A place with a website is identified by that URL; a map-only place by
  // its Google Maps link.
  const existing = rawUrl ? await getPlaceByUrl(rawUrl) : await getPlaceByMapsLink(rawMaps);
  if (existing) {
    if (existing.status === 'rejected') {
      return { status: 200, place: await restorePlace(existing.id), restored: true };
    }
    throw new HttpError(
      409,
      rawUrl
        ? 'That URL is already in your activities. Open the row and use Reanalyse to refresh it.'
        : 'This Google Maps location is already saved.',
    );
  }

  // Maps-only branch — no crawl, direct insert.
  if (!rawUrl) {
    const place = await insertPlace({
      shortName: extractPlaceNameFromMapsUrl(rawMaps) || '📍 Map pin',
      googleMapsLink: rawMaps,
    });
    return { status: 201, place, restored: false };
  }

  // Activity-URL branch — run the analyser pipeline.
  const args = [rawUrl];
  if (rawMaps) args.push('--maps-link', rawMaps);
  const { exitCode, result, tail } = await runAnalyser(args);

  if (!result?.saved) {
    const reason = result?.reason || tail;
    console.error(`Add-activity failed for ${rawUrl} (exit ${exitCode}): ${reason}`);
    throw new HttpError(422, `Activity not saved: ${reason}`);
  }
  const place = await getPlaceById(result.placeId);
  if (!place) throw new HttpError(500, 'Activity was saved but could not be read back.');
  return { status: 201, place, restored: false };
}

async function reanalysePlace(place) {
  if (!place.url) {
    throw new HttpError(400, "This place has no website, so there's nothing to analyse.");
  }
  const { exitCode, result, tail } = await runAnalyser([
    place.url, '--place-id', String(place.id), '--preserve-name', '--preserve-category',
  ]);
  if (!result?.saved) {
    const reason = result?.reason || tail;
    console.error(`Reanalyse failed for ${place.url} (exit ${exitCode}): ${reason}`);
    throw new HttpError(422, `Reanalyse failed: ${reason}`);
  }
  return requirePlace(place.id);
}

// Add and reanalyse run ~30–60s (crawl + LLM + distance) — disable timeouts.
function noTimeout(req, res) {
  req.setTimeout(0);
  res.setTimeout(0);
}

// ---------------------------------------------------------------------------
// Routes keyed by id
// ---------------------------------------------------------------------------

app.get('/api/places', route('load places', async (req, res) => {
  const status = req.query.status === 'rejected' ? 'rejected' : 'active';
  res.json(await listPlaces({ status }));
}));

app.patch('/api/places/:id', route('update place', async (req, res) => {
  const id = parseId(req.params.id);
  const patch = cleanPatch(req.body || {});
  const place = await updatePlace(id, patch);
  if (!place) throw new HttpError(404, 'Place not found');
  res.json({ success: true, place });
}));

// "Delete" rejects the place: it disappears from the list but stays on record,
// so it is never proposed again. See POST .../restore.
app.delete('/api/places/:id', route('remove place', async (req, res) => {
  const place = await rejectPlace(parseId(req.params.id));
  if (!place) throw new HttpError(404, 'Place not found');
  res.json({ success: true, place });
}));

app.post('/api/places/:id/restore', route('restore place', async (req, res) => {
  const place = await restorePlace(parseId(req.params.id));
  if (!place) throw new HttpError(404, 'Place not found');
  res.json({ success: true, place });
}));

app.post('/api/places', route('create place', async (req, res) => {
  noTimeout(req, res);
  const { status, place, restored } = await createPlace(req.body);
  res.status(status).json({ success: true, place, restored });
}));

app.post('/api/places/:id/reanalyse', route('reanalyse', async (req, res) => {
  noTimeout(req, res);
  const place = await requirePlace(parseId(req.params.id));
  res.json({ success: true, place: await reanalysePlace(place) });
}));

// It turned out to be an aggregator or an article, not a place.
app.post('/api/places/:id/convert-to-source', route('move place to sources', async (req, res) => {
  const place = await requirePlace(parseId(req.params.id));
  if (!place.url) throw new HttpError(400, 'A place without a website cannot be a source.');
  if (await countEventsForPlace(place.id)) {
    throw new HttpError(409, 'This place has events. Remove or move them before turning it into a source.');
  }
  const source = await convertPlaceToSource(place.id);
  if (!source) throw new HttpError(404, 'Place not found');
  res.json({ success: true, source });
}));

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

function cleanSourcePatch(body) {
  const patch = {};
  if ('userRating' in body) Object.assign(patch, cleanPatch({ userRating: body.userRating }));
  if ('userComment' in body) Object.assign(patch, cleanPatch({ userComment: body.userComment }));
  if ('name' in body) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) throw new HttpError(400, 'Name is required');
    patch.name = name;
  }
  if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to update');
  return patch;
}

app.get('/api/sources', route('load sources', async (req, res) => {
  const status = req.query.status === 'rejected' ? 'rejected' : 'active';
  res.json(await listSources({ status }));
}));

app.patch('/api/sources/:id', route('update source', async (req, res) => {
  const source = await updateSource(parseId(req.params.id), cleanSourcePatch(req.body || {}));
  if (!source) throw new HttpError(404, 'Source not found');
  res.json({ success: true, source });
}));

app.delete('/api/sources/:id', route('remove source', async (req, res) => {
  const source = await setSourceStatus(parseId(req.params.id), 'rejected');
  if (!source) throw new HttpError(404, 'Source not found');
  res.json({ success: true, source });
}));

app.post('/api/sources/:id/restore', route('restore source', async (req, res) => {
  const source = await setSourceStatus(parseId(req.params.id), 'active');
  if (!source) throw new HttpError(404, 'Source not found');
  res.json({ success: true, source });
}));

app.post('/api/sources/:id/convert-to-place', route('move source to places', async (req, res) => {
  const place = await convertSourceToPlace(parseId(req.params.id));
  if (!place) throw new HttpError(404, 'Source not found');
  res.json({ success: true, place });
}));

// Moving a row fails on the unique URL index when the other list already has
// that URL (possibly among its removed rows).
async function moveOrConflict(move, message) {
  try {
    return await move();
  } catch (error) {
    if (error.code === '23505') throw new HttpError(409, message);
    throw error;
  }
}

// It turned out to be a page worth bookmarking, not somewhere to go.
app.post('/api/places/:id/convert-to-link', route('move place to useful links', async (req, res) => {
  const place = await requirePlace(parseId(req.params.id));
  if (!place.url) throw new HttpError(400, 'A place without a website cannot be a useful link.');
  if (await countEventsForPlace(place.id)) {
    throw new HttpError(409, 'This place has events. Remove or move them before turning it into a useful link.');
  }
  const link = await moveOrConflict(
    () => convertPlaceToLink(place.id),
    'That URL is already saved as a useful link. Look in Useful links and in Removed.',
  );
  if (!link) throw new HttpError(404, 'Place not found');
  res.json({ success: true, link });
}));

app.post('/api/sources/:id/convert-to-link', route('move source to useful links', async (req, res) => {
  const link = await moveOrConflict(
    () => convertSourceToLink(parseId(req.params.id)),
    'That URL is already saved as a useful link. Look in Useful links and in Removed.',
  );
  if (!link) throw new HttpError(404, 'Source not found');
  res.json({ success: true, link });
}));

// ---------------------------------------------------------------------------
// Useful links
// ---------------------------------------------------------------------------

// Creates a link from { url, name? }. A link that was removed earlier is
// restored. A URL that is already a place or a source is refused, so one page
// never sits in two lists. Returns { status, link, restored }.
async function createLink(body) {
  const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
  const rawName = typeof body?.name === 'string' ? body.name.trim() : '';

  let parsed;
  try {
    parsed = new URL(rawUrl);
    if (!/^https?:$/.test(parsed.protocol)) throw new Error('not http(s)');
  } catch {
    throw new HttpError(400, 'The link must be a valid http(s) URL.');
  }

  const existing = await getLinkByUrl(rawUrl);
  if (existing) {
    if (existing.status === 'rejected') {
      return { status: 200, link: await setLinkStatus(existing.id, 'active'), restored: true };
    }
    throw new HttpError(409, 'That URL is already in your useful links.');
  }
  if (await getPlaceByUrl(rawUrl)) {
    throw new HttpError(409, 'That URL is saved as a place.');
  }
  if (await getSourceByUrl(rawUrl)) {
    throw new HttpError(409, 'That URL is saved as a source. Open Sources to move it to useful links.');
  }

  const link = await insertLink({
    url: rawUrl,
    name: rawName || parsed.hostname.replace(/^www\./, ''),
  });
  return { status: 201, link, restored: false };
}

app.get('/api/links', route('load useful links', async (req, res) => {
  const status = req.query.status === 'rejected' ? 'rejected' : 'active';
  res.json(await listLinks({ status }));
}));

app.post('/api/links', route('create useful link', async (req, res) => {
  const { status, link, restored } = await createLink(req.body);
  res.status(status).json({ success: true, link, restored });
}));

app.patch('/api/links/:id', route('update useful link', async (req, res) => {
  const link = await updateLink(parseId(req.params.id), cleanSourcePatch(req.body || {}));
  if (!link) throw new HttpError(404, 'Link not found');
  res.json({ success: true, link });
}));

app.delete('/api/links/:id', route('remove useful link', async (req, res) => {
  const link = await setLinkStatus(parseId(req.params.id), 'rejected');
  if (!link) throw new HttpError(404, 'Link not found');
  res.json({ success: true, link });
}));

app.post('/api/links/:id/restore', route('restore useful link', async (req, res) => {
  const link = await setLinkStatus(parseId(req.params.id), 'active');
  if (!link) throw new HttpError(404, 'Link not found');
  res.json({ success: true, link });
}));

app.post('/api/links/:id/convert-to-source', route('move useful link to sources', async (req, res) => {
  const source = await moveOrConflict(
    () => convertLinkToSource(parseId(req.params.id)),
    'That URL is already saved as a source. Look in Sources and in Removed.',
  );
  if (!source) throw new HttpError(404, 'Link not found');
  res.json({ success: true, source });
}));

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function cleanDate(value, label) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw new HttpError(400, `${label} must be a date in the form YYYY-MM-DD`);
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, `${label} is not a real date`);
  }
  return value;
}

function cleanText(value) {
  if (value == null) return null;
  const text = String(value).trim();
  return text || null;
}

const EVENT_TEXT_FIELDS = [
  'description', 'url', 'locationText', 'googleMapsLink', 'timeNote', 'prepareNote',
  'ageNote', 'price', 'bookingNote', 'checkedAt', 'userComment',
];

// Validates the event fields present in `body` and returns them cleaned.
// Rules that involve several fields are checked by checkEventAsWhole().
function cleanEventFields(body) {
  const fields = {};

  if ('title' in body) {
    const title = cleanText(body.title);
    if (!title) throw new HttpError(400, 'Title is required');
    fields.title = title;
  }
  if ('kind' in body) {
    if (!['event', 'season'].includes(body.kind)) {
      throw new HttpError(400, "Kind must be 'event' or 'season'");
    }
    fields.kind = body.kind;
  }
  if ('placeId' in body) {
    fields.placeId = body.placeId == null ? null : parseId(body.placeId);
  }
  for (const field of ['startDate', 'endDate', 'prepareFrom']) {
    if (!(field in body)) continue;
    if (body[field] == null || body[field] === '') {
      if (field === 'startDate') throw new HttpError(400, 'A start date is required');
      fields[field] = null;
    } else {
      fields[field] = cleanDate(body[field], field);
    }
  }
  for (const field of ['startPrecision', 'endPrecision']) {
    if (!(field in body)) continue;
    if (!['day', 'month'].includes(body[field])) {
      throw new HttpError(400, `${field} must be 'day' or 'month'`);
    }
    fields[field] = body[field];
  }
  if ('dates' in body) {
    if (body.dates == null || (Array.isArray(body.dates) && body.dates.length === 0)) {
      fields.dates = null;
    } else if (!Array.isArray(body.dates)) {
      throw new HttpError(400, 'dates must be a list of dates');
    } else {
      const days = [...new Set(body.dates.map((d) => cleanDate(d, 'Each entry of dates')))].sort();
      // The individual days define the time frame.
      fields.dates = days;
      fields.startDate = days[0];
      fields.endDate = days[days.length - 1];
    }
  }
  if ('sourceUrls' in body) {
    // The source pages the event was found on. Order is kept; repeats go.
    if (body.sourceUrls == null) {
      fields.sourceUrls = null;
    } else if (!Array.isArray(body.sourceUrls)) {
      throw new HttpError(400, 'sourceUrls must be a list of URLs');
    } else {
      const urls = [...new Set(body.sourceUrls.map((u) => String(u ?? '').trim()))];
      if (!urls.every((u) => /^https?:\/\/\S+$/.test(u))) {
        throw new HttpError(400, 'Each entry of sourceUrls must be an http(s) URL');
      }
      fields.sourceUrls = urls.length ? urls : null;
    }
  }
  if ('repeatsYearly' in body) fields.repeatsYearly = body.repeatsYearly === true;
  if ('ageMin' in body) {
    const age = body.ageMin;
    if (age != null && !(Number.isInteger(age) && age >= 0 && age <= 18)) {
      throw new HttpError(400, 'ageMin must be a whole number between 0 and 18');
    }
    fields.ageMin = age ?? null;
  }
  if ('userRating' in body) Object.assign(fields, cleanPatch({ userRating: body.userRating }));
  for (const field of EVENT_TEXT_FIELDS) {
    if (field in body) fields[field] = cleanText(body[field]);
  }
  return fields;
}

// Checks the rules that span fields, on the event as it would be stored.
async function checkEventAsWhole(event) {
  if (event.kind === 'season' && event.placeId == null) {
    throw new HttpError(400, 'A season belongs to a place: placeId is required');
  }
  if (event.endDate && event.endDate < event.startDate) {
    throw new HttpError(400, 'The end date is before the start date');
  }
  if (event.placeId != null && !(await getPlaceById(event.placeId))) {
    throw new HttpError(400, `There is no place with id ${event.placeId}`);
  }
}

async function requireEvent(id) {
  const event = await getEventById(id);
  if (!event) throw new HttpError(404, 'Event not found');
  return event;
}

// ?status=rejected lists removed events; ?placeId=N limits to one place.
app.get('/api/events', route('load events', async (req, res) => {
  const status = req.query.status === 'rejected' ? 'rejected' : 'active';
  const placeId = req.query.placeId ? parseId(req.query.placeId) : null;
  res.json(await listEvents({ status, placeId }));
}));

app.post('/api/events', route('create event', async (req, res) => {
  const body = req.body || {};
  const fields = cleanEventFields(body);
  if (!fields.title) throw new HttpError(400, 'Title is required');
  if (!fields.startDate) throw new HttpError(400, 'A start date is required');
  fields.kind ??= 'event';
  fields.placeId ??= null;
  // A one-day event ends the day it starts. An explicit null end date means
  // "not announced", and a season's end is never assumed.
  if (fields.kind === 'event' && !('endDate' in fields)) fields.endDate = fields.startDate;
  await checkEventAsWhole(fields);

  const duplicate = await findDuplicateEvent(fields);
  if (duplicate) {
    throw new HttpError(
      409,
      duplicate.status === 'rejected'
        ? `This event was removed earlier (id ${duplicate.id}). Restore it instead of adding it again.`
        : `This event is already saved (id ${duplicate.id}).`,
    );
  }
  res.status(201).json({ success: true, event: await insertEvent(fields) });
}));

app.patch('/api/events/:id', route('update event', async (req, res) => {
  const existing = await requireEvent(parseId(req.params.id));
  const patch = cleanEventFields(req.body || {});
  if (Object.keys(patch).length === 0) throw new HttpError(400, 'Nothing to update');
  // Changing the range of an event that lists individual days would leave the
  // two out of step, so the days have to be changed (or cleared) instead.
  if (existing.dates && !('dates' in patch) && ('startDate' in patch || 'endDate' in patch)) {
    throw new HttpError(400, 'This event lists individual days. Change `dates`, or set it to null first.');
  }
  await checkEventAsWhole({ ...existing, ...patch });
  res.json({ success: true, event: await updateEvent(existing.id, patch) });
}));

// The owner opened the event, so it is no longer new.
app.post('/api/events/:id/seen', route('mark event as seen', async (req, res) => {
  const event = await markEventSeen(parseId(req.params.id));
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

// Removing rejects the event: hidden, but remembered so it isn't added again.
app.delete('/api/events/:id', route('remove event', async (req, res) => {
  const event = await setEventStatus(parseId(req.params.id), 'rejected');
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

// The optional note of a reaction: text of up to 2000 characters, or null.
function cleanReactionNote(body) {
  if (body.note != null && typeof body.note !== 'string') throw new HttpError(400, 'Note must be text');
  const note = (body.note || '').trim();
  if (note.length > 2000) throw new HttpError(400, 'Note is too long (2000 characters at most)');
  return note || null;
}

// Body (all optional): { reasons: [ids from src/notInterestedReasons.js], note }.
function cleanNotInterested(body) {
  const reasons = body.reasons ?? [];
  if (!Array.isArray(reasons) || reasons.some((r) => !NOT_INTERESTED_REASON_IDS.includes(r))) {
    throw new HttpError(400, `Reasons must be a list of: ${NOT_INTERESTED_REASON_IDS.join(', ')}`);
  }
  return { reasons: [...new Set(reasons)], note: cleanReactionNote(body) };
}

// Body (optional): { note }. The event stays in the list; the reaction is
// kept to learn the owner's taste. Sending it again changes the note.
app.post('/api/events/:id/interested', route('mark event as interesting', async (req, res) => {
  const event = await setEventInterested(parseId(req.params.id), { note: cleanReactionNote(req.body || {}) });
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

// The owner changed their mind: clears the flag and its note.
app.delete('/api/events/:id/interested', route('clear interest in event', async (req, res) => {
  const event = await clearEventInterested(parseId(req.params.id));
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

// Records that the owner is not interested in the event, with the reasons and
// a note. The event stays in the list, marked. Sending it again changes them;
// marking it as interesting clears this.
app.post('/api/events/:id/not-interested', route('mark event as not interesting', async (req, res) => {
  const event = await setEventNotInterested(parseId(req.params.id), cleanNotInterested(req.body || {}));
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

// The owner changed their mind: clears the flag, its reasons and its note.
app.delete('/api/events/:id/not-interested', route('clear lack of interest in event', async (req, res) => {
  const event = await clearEventNotInterested(parseId(req.params.id));
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

// The judge's verdict: body { verdict: 'keep' | 'out', reason }. Written by
// the judge skill after a scout run; the app hides events judged out from its
// lists and shows them under the "Judged out" filter. DELETE clears it.
app.post('/api/events/:id/judge', route('record judge verdict', async (req, res) => {
  const body = req.body || {};
  if (!['keep', 'out'].includes(body.verdict)) throw new HttpError(400, "verdict must be 'keep' or 'out'");
  const reason = cleanText(body.reason);
  if (body.verdict === 'out' && !reason) throw new HttpError(400, 'A verdict of out needs a reason');
  if (reason && reason.length > 500) throw new HttpError(400, 'Reason is too long (500 characters at most)');
  const event = await setEventJudgement(parseId(req.params.id), { verdict: body.verdict, reason });
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

app.delete('/api/events/:id/judge', route('clear judge verdict', async (req, res) => {
  const event = await setEventJudgement(parseId(req.params.id), { verdict: null });
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

app.post('/api/events/:id/restore', route('restore event', async (req, res) => {
  const event = await setEventStatus(parseId(req.params.id), 'active');
  if (!event) throw new HttpError(404, 'Event not found');
  res.json({ success: true, event });
}));

// ---------------------------------------------------------------------------

try {
  await runMigrations(pool);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

app.listen(PORT, () => {
  console.log(`API server running at http://localhost:${PORT}`);
});

startJobs();
