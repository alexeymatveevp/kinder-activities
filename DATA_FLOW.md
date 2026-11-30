# Data Flow Documentation

## Overview

**Kinder Activities** discovers and catalogues kid-friendly activities in Munich and Bavaria. It combines Google search, web crawling, and LLM analysis. A **PostgreSQL** database is the source of truth; a small **Express** server (Node) serves the React frontend; Python scripts enrich the database.

What belongs in the database, and what does not, is defined in [RESEARCH_CRITERIA.md](RESEARCH_CRITERIA.md).

## Architecture

```
┌────────────────────────────────────────────────────────────────────────┐
│                              PostgreSQL                                │
│   places    fixed locations you can visit                              │
│   events    anything with a time frame; optionally linked to a place   │
│   sources   calendars, blogs, aggregators that are read for findings   │
│   schema_migrations   which files of db/migrations have been applied   │
└────────────────────────────────────────────────────────────────────────┘
                                   ▲
                   ┌───────────────┼───────────────┐
                   │               │               │
                   ▼               ▼               ▼
      ┌─────────────────────┐  ┌─────────────┐  ┌──────────────┐
      │  Express API (Node) │  │  Python     │  │  Telegram    │
      │  node-server/       │  │  Scripts    │  │  Bot         │
      │                     │  │             │  │              │
      │  migrate.js         │  │  run.py     │  │  bot.py      │
      │  db.js (pg)         │  │  serp.py    │  │              │
      │  server.js (:3002)  │  │  analyser   │  │              │
      │                     │  │  crawler    │  │              │
      └──────────┬──────────┘  │  distance   │  └──────────────┘
                 ▲             └─────────────┘
                 │
             /api/* (via Vite proxy in dev)
                 │
      ┌────────────────────────┐
      │  React Frontend        │
      │  src/App.jsx, api.js   │
      │                        │
      │  - Places list, map    │
      │  - Sources, Removed    │
      │  - Filter / search     │
      │  - Edit / rate         │
      └────────────────────────┘
```

The Express API uses `pg` (node-postgres). Python services use `psycopg`. Both connect to the same Postgres instance via `DATABASE_URL`.

---

## Schema and migrations

The schema lives in `db/migrations/NNN_*.sql`. `node-server/migrate.js` applies every file that is not yet recorded in `schema_migrations`, each in its own transaction, **before the API starts listening**. Run it by hand with `npm run migrate`.

The Python services never create or alter tables. `server/db_service.py` checks on first connect that the schema is at least `REQUIRED_SCHEMA_VERSION` and stops with instructions if not. Start the API before the bot or the enrichment scripts.

| File | What it does |
|------|--------------|
| `001_identity_and_status.sql` | Numeric `id`, `status` (active / rejected), age and booking columns, and the `url_key()` function |
| `002_places_and_sources.sql` | Renames `activities` to `places`, keyed by `id`; moves aggregators and articles to `sources`; map-only places lose their fake url |
| `002_places_and_sources_down.sql` | Rollback of 002, run by hand (never applied automatically) |
| `003_events.sql` | Creates `events` |

Identifiers are camelCase and double-quoted everywhere, matching the JSON served to the frontend.

### `places`

| Column | Notes |
|--------|-------|
| `id` | Primary key |
| `url` | Official website. Empty for a map-only place. Unique under `url_key()` |
| `shortName`, `category`, `description`, `services`, `openHours`, `address`, `price` | Written by the analyser |
| `googleMapsLink` | Identifies a map-only place (unique where `url` is empty) |
| `drivingMinutes`, `transitMinutes`, `distanceKm` | From `distance_from_home.py` |
| `ageMin`, `ageNote` | Minimum age when the site states one, and its wording |
| `indoorOutdoor`, `bookingNote`, `watched`, `checkedAt` | Reserved for research; see RESEARCH_CRITERIA.md |
| `userRating`, `userComment` | Owned by the user; the analyser never writes them |
| `status`, `rejectedAt` | `rejected` means the user removed it; the row stays so research skips it |
| `alive`, `createdAt`, `lastUpdated` | Housekeeping |

### `events`

An event may belong to a place (`placeId`) or stand alone. A place's season, such as a ski area open from December to March, is an event with `kind = 'season'`.

| Column | Notes |
|--------|-------|
| `id`, `placeId`, `kind` | `kind` is `event` or `season`; a season needs a place |
| `title`, `description`, `url`, `locationText`, `googleMapsLink` | What and where |
| `startDate`, `endDate` | `endDate` empty means "not announced"; a one-day event has both equal |
| `startPrecision`, `endPrecision` | `day` or `month`. `month` marks the date as approximate |
| `dates` | Individual days when they are not contiguous. `startDate` and `endDate` are then the first and last |
| `timeNote` | Time slots, "sold out" |
| `repeatsYearly` | A yearly season whose end has passed is shown rolled forward a year, as approximate |
| `prepareFrom`, `prepareNote` | When to act ahead: booking opens, registration deadline |
| `ageMin`, `ageNote`, `price`, `bookingNote`, `sourceUrl`, `checkedAt` | As for places |
| `userRating`, `userComment`, `status`, `rejectedAt`, `createdAt`, `lastUpdated` | As for places |

The status of an event (starts in N days, on now, ends in N days, closed until a date, booking opens) is **not stored**. It is computed in the browser by `src/timeStatus.js`, because the app caches API responses for up to a day. `npm test` runs its unit tests.

### `sources`

| Column | Notes |
|--------|-------|
| `id`, `url`, `name` | `url` is unique under `url_key()` |
| `userRating`, `userComment` | |
| `placeId` | Optional link to the place whose channel this is |
| `status`, `rejectedAt`, `createdAt`, `lastUpdated` | |

### What "the same URL" means

`url_key(url)` is a SQL function used by both Node and Python: the scheme, a leading `www.`, the fragment and trailing slashes are ignored, and the host is lower-cased. `http://www.example.de/x/` and `https://example.de/x` are the same place.

---

## API

All routes are under `/api`. Rows are addressed by numeric `id`.

| Route | What it does |
|-------|--------------|
| `GET /places?status=active\|rejected` | List places |
| `PATCH /places/:id` | Change any of `userRating`, `category`, `shortName`, `userComment`, `googleMapsLink` |
| `DELETE /places/:id` | Remove: marks the place rejected |
| `POST /places/:id/restore` | Undo a removal |
| `POST /places` | Add from `{ url?, googleMapsLink? }`. A URL runs the analyser; a rejected one is restored instead |
| `POST /places/:id/reanalyse` | Crawl and extract again, keeping name, category, rating and note |
| `POST /places/:id/convert-to-source` | The place is really an aggregator or article |
| `GET /sources?status=…`, `PATCH`, `DELETE /sources/:id`, `POST /sources/:id/restore` | Same pattern for sources |
| `POST /sources/:id/convert-to-place` | The source is really a place |
| `GET /events?status=…&placeId=…` | List events; active listings hide events of removed places |
| `POST /events`, `PATCH /events/:id` | Create and change events; cross-field rules are validated |
| `DELETE /events/:id`, `POST /events/:id/restore` | Remove and restore |

The API has no authentication.

---

## Full Pipeline (`run.py`)

Execute `npm run run` to run steps 1–4 in sequence:

```
Step 1: serp.py                        → data/serp/query.json
Step 2: merge-serp-query-to-allurls.py → updates data/all-urls.json
Step 3: check-alive.py                 → updates data/all-urls.json (alive + contentType)
Step 4: run_analyser_for_all_urls.py   → writes to Postgres (places)
```

---

## Step 1: SERP Search (`serp.py`)

**Purpose:** Find new activity URLs via Google Search using SerpAPI.

- Generates random queries combining keyword groups:
  - **A:** "Kinder", "mit Kindern", "Familie"
  - **B:** "Aktivitäten", "Freizeit", "Ausflüge", "Tipps"
  - **C:** "München", "Umgebung München", "Bayern"
  - **Extra filters:** "Indoor", "Geheimtipps", "Wochenende", "Kleinkinder", "kostenlos"
- Runs 1 query × 10 pages × 10 results per run

**Output:**
- `data/serp/query.json` — list of `{title, link, snippet}`
- `data/serp/last-serp-requests.json` — metadata

---

## Step 2: Merge SERP Results (`merge-serp-query-to-allurls.py`)

Adds new URLs from `data/serp/query.json` into `data/all-urls.json`.

**Entry schema:**
```json
{
  "url": "https://example.com",
  "visited": false,
  "title": "Google Search Title",
  "snippet": "Snippet text",
  "alive": true,
  "contentType": "website"
}
```

---

## Step 3: Check Alive (`check-alive.py`)

Verifies which URLs are reachable and determines content type.

- Concurrent HEAD/GET requests via aiohttp (max 10 concurrent)
- Sets `alive` (status < 400) and `contentType` (website, pdf, json, …)

Only URLs with `contentType === "website"` and `alive === true` proceed to Step 4.

---

## Step 4: Analyse & Extract (`run_analyser_for_all_urls.py`)

Crawls websites, extracts structured data with an LLM, and writes places to Postgres.

**Filter:** only alive website URLs that are not yet known. A URL is known if it is a place (active **or rejected**) or a source, so nothing the user removed is analysed again.

### 4a. Web Crawling (`crawler.py` — Scrapy)
- Crawls up to 10 pages per site (main + 9 linked)
- Prioritizes links with keywords: kontakt, preise, öffnungszeiten, anfahrt, angebot, about, etc.
- Strips scripts, styles, navigation, footers
- Does not run JavaScript, so pages that render in the browser come back empty

### 4b. LLM Analysis (`llm_service.py` — OpenAI gpt-4o-mini)
- Truncates content to 100,000 chars
- Extracts: **category**, **openHours**, **address**, **prices**, **services**, **description**, **shortName**, **ageRange**

### 4c. Distance Calculation (`distance_from_home.py`)
If address is found:
1. Geocode via Nominatim (OpenStreetMap — free)
2. Driving time via OSRM (free routing engine)
3. Transit estimate: `driving_time × 1.8 + 12 min`

### Output
`data_service.build_place_fields()` turns the analyser result into the fields to store (the age range becomes `ageNote`, plus `ageMin` when it states a clear minimum). `data_service.save_or_update_activity()` inserts a new place or updates the existing one.

An update writes **only the analyser's own columns** (`ANALYSER_COLUMNS` in `db_service.py`). Ratings, notes and `status` are never touched, and a field the analyser did not find this time keeps its stored value.

---

## Adding and reanalysing from the app

`POST /api/places` and `POST /api/places/:id/reanalyse` run `server/process-one-item.py` as a child process:

```
process-one-item.py <url> [--place-id N] [--preserve-name] [--preserve-category] [--maps-link URL]
```

The script's last output line is `RESULT_JSON:{...}` with `saved` and either `placeId` and `updated`, or `reason`. It exits 0 when the place was saved and 2 when not. The API returns the reason to the app instead of reporting success.

---

## Telegram Bot (`bot.py`)

Alternative input method — submit a single URL for analysis on demand, optionally with a Google Maps link in the same message. Uses the same `analyser.py` → `crawler.py` + `llm_service.py` + `distance_from_home.py` pipeline and the same `build_place_fields()` / `save_or_update_activity()` functions.

A maps-only message (one Google Maps URL, optional free-text name) creates a place without a `url` and without crawling. A message to the bot is the owner adding something by hand, so a place that was removed earlier becomes active again.

---

## Data Files

| File | Purpose | Status |
|------|---------|--------|
| Postgres `places`, `events`, `sources` | Source of truth | **Active** |
| `data/all-urls.json` | URL candidate list with alive/contentType metadata | **Active** — updated by pipeline |
| `data/serp/query.json` | Latest SERP search results | **Active** — overwritten each run |
| `data/serp/last-serp-requests.json` | SERP run metadata | **Active** |
| `data/cleanup/` | One-off review of aggregator rows and backups (2026-11-30) | Reference |

The Postgres connection is configured via the `DATABASE_URL` env var.

---

## Module Dependency Map

```
run.py (orchestrator)
├── serp.py (SerpAPI search)
├── merge-serp-query-to-allurls.py (JSON merge)
├── check-alive.py (aiohttp concurrent checks)
└── run_analyser_for_all_urls.py
    ├── analyser.py
    │   ├── crawler.py (Scrapy spider)
    │   ├── llm_service.py (OpenAI gpt-4o-mini)
    │   └── distance_from_home.py (OSRM + Nominatim)
    └── data_service.py (build_place_fields, save_or_update_activity)
        └── db_service.py (PostgreSQL — psycopg)

bot.py (Telegram bot)
├── analyser.py (same pipeline)
└── data_service.py

process-one-item.py (run by the API for Add and Reanalyse)
├── analyser.py
└── data_service.py

node-server/server.js (Express API, :3002)
├── node-server/migrate.js (applies db/migrations before listening)
└── node-server/db.js (PostgreSQL — pg)

src/App.jsx (React)
├── src/api.js (all fetch calls)
└── src/timeStatus.js (event status; tested by src/timeStatus.test.js)
```

`server/run_distance_for_all.py` is stale: it reads `data/data.json`, which no longer exists, and does not touch Postgres.

---

## Environment Variables

| Variable | Used By | Purpose |
|----------|---------|---------|
| `DATABASE_URL` | Node + Python | PostgreSQL connection string (required). A value already in the environment wins over `.env` |
| `OPENAI_API_KEY` | `llm_service.py` | LLM analysis |
| `TELEGRAM_BOT_TOKEN` | `bot.py` | Telegram bot (optional) |
| `VITE_BASE_PATH` | Vite build | Sub-path the frontend is served under |

SerpAPI key is hardcoded in `serp.py`.
