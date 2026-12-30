# Data Flow Documentation

## Overview

**Kinder Activities** discovers and catalogues kid-friendly activities in Munich and Bavaria. It combines web crawling and LLM analysis. A **PostgreSQL** database is the source of truth; a small **Express** server (Node) serves the React frontend; Python scripts enrich the database.

What belongs in the database, and what does not, is defined in [RESEARCH_CRITERIA.md](RESEARCH_CRITERIA.md).

## Architecture

```
┌────────────────────────────────────────────────────────────────────────┐
│                              PostgreSQL                                │
│   places    fixed locations you can visit                              │
│   events    anything with a time frame; optionally linked to a place   │
│   sources   calendars, blogs, aggregators that are read for findings   │
│   links     useful links: pages worth keeping bookmarked               │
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
      │  migrate.js         │  │  process-   │  │  bot.py      │
      │  db.js (pg)         │  │  one-item   │  │              │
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
      │  - Useful links        │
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
| `004_links.sql` | Creates `links` (useful links) and moves the two pages the owner named as useful links into it, from `sources` or `places` |
| `004_links_down.sql` | Rollback of 004, run by hand: links go back to `sources` |
| `005_event_seen.sql` | Adds `events.seenAt`; every event already stored counts as seen |
| `006_event_sources.sql` | Replaces `events.sourceUrl` with the list `sourceUrls` |
| `007_place_visited.sql` | Adds `places.visited` |
| `008_event_not_interested.sql` | Adds `events.notInterested` |
| `009_event_not_interested_reasons.sql` | Adds `events.notInterestedReasons` |
| `010_event_interested.sql` | Adds `events.interested` |
| `011_event_judge.sql` | Adds `events.judgeVerdict`, `judgeReason`, `judgedAt` |
| `012_categories_in_russian.sql` | Translates `places.category` from English codes to Russian names |
| `013_merge_categories.sql` | Merges and renames some of them: `Игровые`, `Природа`, `Музеи`, `Представления` |
| `014_classes_category.sql` | Merges `Обучение` and `Творчество` into `Занятия` |
| `015_attractions_category.sql` | Renames `Парк` to `Аттракционы` |
| `016_remove_unused_categories.sql` | Drops `Ферма`, `Спорт` and the empty categories; their places go to `Другое` or `Аттракционы` |

Identifiers are camelCase and double-quoted everywhere, matching the JSON served to the frontend.

### `places`

| Column | Notes |
|--------|-------|
| `id` | Primary key |
| `url` | Official website. Empty for a map-only place. Unique under `url_key()` |
| `shortName`, `category`, `description`, `services`, `openHours`, `address`, `price` | Written by the analyser. `category` is a Russian name; the list is in `src/categories.js` (icons, colours) and `server/llm_service.py`, and a test keeps the two equal |
| `googleMapsLink` | Identifies a map-only place (unique where `url` is empty) |
| `drivingMinutes`, `transitMinutes`, `distanceKm` | From `distance_from_home.py` |
| `ageMin`, `ageNote` | Minimum age when the site states one, and its wording |
| `indoorOutdoor`, `bookingNote`, `watched`, `checkedAt` | Reserved for research; see RESEARCH_CRITERIA.md |
| `userRating`, `userComment`, `visited` | Owned by the user; the analyser never writes them. `visited` is what the Visited and Not visited filters of the Places list go by |
| `status`, `rejectedAt` | `rejected` means the user removed it; the row stays so research skips it |
| `alive`, `createdAt`, `lastUpdated` | Housekeeping |

### `events`

An event may belong to a place (`placeId`) or stand alone. A place's season, such as a ski area open from December to March, is an event with `kind = 'season'`.

| Column | Notes |
|--------|-------|
| `id`, `placeId`, `kind` | `kind` is `event` or `season`; a season needs a place |
| `title`, `description`, `url`, `locationText`, `googleMapsLink` | What and where. `url` is the organiser's own page; the app's title link opens it, or the first of `sourceUrls` when it is empty |
| `startDate`, `endDate` | `endDate` empty means "not announced"; a one-day event has both equal |
| `startPrecision`, `endPrecision` | `day` or `month`. `month` marks the date as approximate |
| `dates` | Individual days when they are not contiguous. `startDate` and `endDate` are then the first and last |
| `timeNote` | Time slots, "sold out" |
| `repeatsYearly` | A yearly season whose end has passed is shown rolled forward a year, as approximate |
| `prepareFrom`, `prepareNote` | When to act ahead: booking opens, registration deadline |
| `ageMin`, `ageNote`, `price`, `bookingNote`, `checkedAt` | As for places. An event added by the scout has no `checkedAt`: its facts come from a source's listing and are not confirmed |
| `sourceUrls` | Every source page the event was found on, the most detailed first. The app lists them under the event as "Found on" links |
| `interested` | The owner pressed "Interested": the event stays in the list, marked (the button turns green). An optional note typed in the pop-up is saved in `userComment`. Pressing it again edits the note, and "No longer interested" clears the flag and the note. It excludes `notInterested`: setting one clears the other, together with the note that came with it. Kept to learn the owner's taste for events |
| `notInterested`, `notInterestedReasons` | The owner pressed "Not interested": the event stays in the list, marked (the button turns red). The reasons are ids of the quick buttons in the pop-up (`src/notInterestedReasons.js`: far, age, timing, not-event, details); the list may be empty. A free-text note typed in the pop-up is saved in `userComment`. "Interested after all" clears the flag, the reasons and the note. It excludes `interested`: setting one clears the other. Removing the event is a separate step (`status = 'rejected'`), and restoring a removed event clears the flag. Older rows may be both removed and marked. All of it is kept to learn the owner's taste for events |
| `judgeVerdict`, `judgeReason`, `judgedAt` | The judge's verdict on the event against the owner's taste ([TASTE.md](TASTE.md)): `keep` or `out`, a one-sentence reason and the day. Written only by the judge (`judge-events` skill) after a scout run; empty means not judged yet. An event judged `out` is not removed: the app hides it from the lists and the calendar and shows it under the **Отсеянные** (judged out) filter. Pressing Interested on it brings it back; that pair (out and interested) is a judge miss, read on the next judge run to correct TASTE.md |
| `seenAt` | The day the owner first opened the event. Empty means **new**: the app marks it and offers a "New" filter. Opening the event's link, or clicking the mark, sets it |
| `userRating`, `userComment`, `status`, `rejectedAt`, `createdAt`, `lastUpdated` | As for places |

The status of an event (starts in N days, on now, ends in N days, closed until a date, booking opens) is **not stored**. It is computed in the browser by `src/timeStatus.js`, because the app caches API responses for up to a day. `npm test` runs its unit tests.

### Housekeeping of past events (`jobs/`)

`jobs/` holds the jobs that run inside the API process; `jobs/index.js` lists them. Each runs once about 30 seconds after the API starts and then every 24 hours. The server restarts the API every morning at 06:00, so each job runs at least daily without any setup on the server. `KINDER_JOBS=off` in the environment runs none.

The one job so far, `jobs/housekeeping.js`, **deletes events that are over**: the run after an event's last day removes it, with no grace period (the owner's decision on 2026-12-13). It keeps, for good, any event that is marked `notInterested` or `interested`, has a star rating or has a note; once over, the app lists those only under the **С отметкой** (marked) filter on the Events page, which shows every marked event. The decision is made by `jobs/pastEvents.js`, which asks `src/timeStatus.js` whether the event is over, so it can only touch events the app has stopped listing. Seasons that repeat every year and events without an end date never end.

- `npm run housekeeping` lists what it would delete. `npm run housekeeping -- --apply` deletes it.
- Every deleted event is logged with its id, title and dates (`journalctl -u kinder-activities-api | grep housekeeping`).
- A run that would delete more than 100 events deletes nothing and logs why.
- Nothing refers to an event by foreign key, so a deleted row leaves nothing dangling. Removing an event in the app is still `status = 'rejected'`; only this job deletes rows.

### `sources`

| Column | Notes |
|--------|-------|
| `id`, `url`, `name` | `url` is unique under `url_key()` |
| `userRating`, `userComment` | |
| `placeId` | Optional link to the place whose channel this is |
| `status`, `rejectedAt`, `createdAt`, `lastUpdated` | |

### `links`

Useful links: pages worth keeping bookmarked that are not a place, not an event, and not read to find places or events. Nothing is analysed; a link is a URL, a name, a rating and a note.

| Column | Notes |
|--------|-------|
| `id`, `url`, `name` | `url` is unique under `url_key()` |
| `userRating`, `userComment` | |
| `status`, `rejectedAt`, `createdAt`, `lastUpdated` | |

One page sits in one list only: the API refuses to add a link whose URL is already a place or a source, and refuses to add a place whose URL is a link.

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
| `POST /places/:id/convert-to-link`, `POST /sources/:id/convert-to-link` | The place or source is only a page worth bookmarking |
| `GET /links?status=…`, `PATCH`, `DELETE /links/:id`, `POST /links/:id/restore` | Same pattern for useful links |
| `POST /links` | Add from `{ url, name? }`. Nothing is analysed; a rejected one is restored instead |
| `POST /links/:id/convert-to-source` | The link should be read for places and events |
| `GET /events?status=…&placeId=…` | List events; active listings hide events of removed places |
| `POST /events`, `PATCH /events/:id` | Create and change events; cross-field rules are validated |
| `DELETE /events/:id`, `POST /events/:id/restore` | Remove and restore |
| `POST /events/:id/interested` | Set `interested` and leave the event in the list. Body, optional: `{ note }`; sending it again changes the note |
| `DELETE /events/:id/interested` | Clear `interested` and the note |
| `POST /events/:id/not-interested` | Set `notInterested`, clear `interested`; the event stays in the list. Body, all optional: `{ reasons: [ids], note }`; unknown reason ids are refused. Sending it again changes them |
| `DELETE /events/:id/not-interested` | Clear `notInterested`, the reasons and the note |
| `POST /events/:id/judge` | The judge's verdict. Body: `{ verdict: 'keep' \| 'out', reason }`; an `out` needs a reason. Sets `judgedAt` to today and leaves `lastUpdated` alone |
| `DELETE /events/:id/judge` | Clear the verdict, so the next judge run judges the event again |
| `POST /events/:id/seen` | The owner opened the event; it stops being new |

The API has no authentication.

---

## Analysing a website (`analyser.py`)

`analyse_url()` crawls one website, extracts structured data with an LLM and adds travel times. It is called for one URL at a time: by `process-one-item.py` (Add and Reanalyse in the app, or the command line) and by the Telegram bot. Both first check that the URL answers and is an HTML page.

Nothing searches the web for new URLs. An earlier keyword-search pipeline (SerpAPI, `run.py`, a URL list in `data/all-urls.json`) was removed on 2026-12-01. Whether a URL is already known is answered by the database: as a place (active **or rejected**) or as a source.

### Web Crawling (`crawler.py` — Scrapy)
- Crawls up to 10 pages per site (main + 9 linked)
- Prioritizes links with keywords: kontakt, preise, öffnungszeiten, anfahrt, angebot, about, etc.
- Strips scripts, styles, navigation, footers
- Does not run JavaScript, so pages that render in the browser come back empty

### LLM Analysis (`llm_service.py` — OpenAI gpt-4o-mini)
- Truncates content to 100,000 chars
- Extracts: **category**, **openHours**, **address**, **prices**, **services**, **description**, **shortName**, **ageRange**

### Distance Calculation (`distance_from_home.py`)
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

There are none. Everything is in Postgres (`places`, `events`, `sources`, `links`), configured via the `DATABASE_URL` env var. The git-ignored `data/` folder belonged to the removed search pipeline and is no longer read or written.

---

## Module Dependency Map

```
process-one-item.py (run by the API for Add and Reanalyse)
├── analyser.py
│   ├── crawler.py (Scrapy spider)
│   ├── llm_service.py (OpenAI gpt-4o-mini)
│   └── distance_from_home.py (OSRM + Nominatim)
└── data_service.py (build_place_fields, save_or_update_activity)
    └── db_service.py (PostgreSQL — psycopg)

bot.py (Telegram bot)
├── analyser.py (same pipeline)
└── data_service.py

node-server/server.js (Express API, :3002)
├── node-server/migrate.js (applies db/migrations before listening)
├── node-server/db.js (PostgreSQL — pg)
└── jobs/index.js (scheduled jobs)
    └── jobs/housekeeping.js (deletes past events)
        └── jobs/pastEvents.js (the rule; uses src/timeStatus.js; tested by jobs/pastEvents.test.js)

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
| `KINDER_JOBS` | Node API | Set to `off` to run no scheduled jobs (see `jobs/`) |
