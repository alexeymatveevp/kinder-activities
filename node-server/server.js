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
} from './db.js';
import { runMigrations } from './migrate.js';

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

async function requirePlaceByUrl(url) {
  if (!url) throw new HttpError(400, 'URL is required');
  const place = await getPlaceByUrl(url);
  if (!place) throw new HttpError(404, 'Activity not found');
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

// ---------------------------------------------------------------------------
// Older routes keyed by url. Kept so a browser tab opened before a deploy
// keeps working; they share the logic above. To be removed once events ship.
// ---------------------------------------------------------------------------

app.get('/api/activities', route('load activities', async (req, res) => {
  res.json(await listPlaces({ status: 'active' }));
}));

function legacyPatch(field, bodyKey) {
  return route(`update ${bodyKey}`, async (req, res) => {
    const existing = await requirePlaceByUrl(req.body?.url);
    const patch = cleanPatch({ [field]: req.body[bodyKey] });
    const activity = await updatePlace(existing.id, patch);
    res.json({ success: true, activity });
  });
}

app.put('/api/activities/rating', legacyPatch('userRating', 'rating'));
app.put('/api/activities/category', legacyPatch('category', 'category'));
app.put('/api/activities/name', legacyPatch('shortName', 'name'));
app.put('/api/activities/comment', legacyPatch('userComment', 'comment'));
app.put('/api/activities/maps-link', legacyPatch('googleMapsLink', 'googleMapsLink'));

app.post('/api/activities', route('create activity', async (req, res) => {
  noTimeout(req, res);
  const { status, place } = await createPlace(req.body);
  res.status(status).json({ success: true, activity: place });
}));

app.post('/api/activities/reanalyse', route('reanalyse', async (req, res) => {
  noTimeout(req, res);
  const existing = await requirePlaceByUrl(req.body?.url);
  res.json({ success: true, activity: await reanalysePlace(existing) });
}));

app.delete('/api/activities', route('remove activity', async (req, res) => {
  const existing = await requirePlaceByUrl(req.body?.url);
  await rejectPlace(existing.id);
  res.json({ success: true, message: 'Activity removed successfully' });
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
