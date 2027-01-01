# Kinder Activities: guide for agents

A personal app that collects things to do with small children around Munich: **places** to visit, **events** with a date, the **sources** they are found in, and **useful links** worth keeping bookmarked. One owner, one server. React frontend, a small Express API, PostgreSQL, and Python scripts that crawl and analyse websites.

Read this file first. It says where everything is written down and which rules are easy to break.

## Where to read what

| If you need to know | Read |
|---|---|
| What belongs in the app: what counts as a place, an event, a source or a useful link, the area, what to record | [RESEARCH_CRITERIA.md](RESEARCH_CRITERIA.md) |
| What the owner likes and does not like, and the rules the judge applies | [TASTE.md](TASTE.md) |
| Tables and columns, API routes, migrations, the crawl and analyse pipeline, the Telegram bot | [DATA_FLOW.md](DATA_FLOW.md) |
| Setup, environment variables, npm scripts | [README.md](README.md) |
| The server: where things are, how a version gets deployed, logs, backup and rollback | [deploy/README.md](deploy/README.md) |
| The server's address, the login, the live URLs | `deploy/SERVER.local.md` (not in git; present on the owner's machine) |
| How to find events in the sources (the scout skill) | [.claude/skills/scout-events/SKILL.md](.claude/skills/scout-events/SKILL.md) |
| How new events are judged against the owner's taste (the judge skill, run after the scout) | [.claude/skills/judge-events/SKILL.md](.claude/skills/judge-events/SKILL.md) |
| How the judge learns from the owner's marks (run before scout and judge, from time to time) | [.claude/skills/improve-judge/SKILL.md](.claude/skills/improve-judge/SKILL.md) |
| How time frames were meant to look in the app | [docs/sketches/2026-11-30-time-frames.html](docs/sketches/2026-11-30-time-frames.html) |
| What each schema change did | the header comment of each file in [db/migrations/](db/migrations/) |

## The repository

| Path | What it is |
|---|---|
| `src/` | React frontend. `App.jsx` is the app, `api.js` holds every call to the backend, `EventCalendar.jsx` the calendar, `MapScreen.jsx` the map. `timeStatus.js` and `calendarDates.js` are pure date logic with tests next to them |
| `node-server/` | Express API. `server.js` has the routes, `db.js` the SQL, `migrate.js` applies `db/migrations` |
| `db/migrations/` | The database schema, as numbered SQL files |
| `jobs/` | Jobs that run inside the API process, on a schedule. `index.js` lists them; so far `housekeeping.js` deletes past events. Add new jobs here |
| `server/` | Python: `analyser.py`, `crawler.py`, `llm_service.py` (extract facts from a website), `process-one-item.py` (run by the API for Add and Reanalyse), `bot.py` (Telegram), `db_service.py` and `data_service.py` (storage) |
| `deploy/` | `update-vps.sh` and the server guide |
| `.claude/launch.json` | Starts the API against the local dev database, and the web dev server |

GitHub: `alexeymatveevp/kinder-activities`. The repository is **public**. The branch `main` is what the server runs.

## Commands

| Command | What it does |
|---|---|
| `npm run dev:all` | API on :3002 and the web dev server on :5174 |
| `npm test` | Unit tests (`node --test`) for the date logic and the housekeeping rule |
| `npm run lint` | ESLint |
| `npm run build` | Production build into `dist/` |
| `npm run migrate` | Apply pending database migrations |
| `npm run housekeeping` | List the past events the housekeeping job would delete; add `-- --apply` to delete them |
| `server/venv/bin/python server/process-one-item.py <url>` | Analyse one website and store it as a place |

There are no tests for the API, the Python code or the UI. Check those by running them.

## Rules that are easy to break

1. **Pushing to `main` deploys.** The server pulls `main` every morning at 06:00 and restarts, applying any new migration. Do not push work that is not ready, and do not leave the server on another branch. See [deploy/README.md](deploy/README.md).
2. **Never test against the database in `.env`.** Pass a local one on the command line, for example `DATABASE_URL=postgresql://localhost:5432/kinder_activities_dev npm run server`. A value in the environment wins over `.env`.
3. **Schema changes are migration files only.** Add `db/migrations/NNN_name.sql`. The API applies it at start. The Python code never creates or alters tables; it checks `REQUIRED_SCHEMA_VERSION` in `server/db_service.py`, so raise that when Python needs a newer schema.
4. **A change with a migration is deployed by hand** with `deploy/update-vps.sh`, which backs up first. The morning job takes no backup.
5. **Rows are addressed by `id`, never by URL.** A place may have no URL at all (it then has a Google Maps link).
6. **Nothing is deleted.** "Remove" sets `status = 'rejected'` and the row stays, so research never proposes it again. Keep it that way in new code. The one exception is the housekeeping job in `jobs/`, which deletes events the day after they end, unless they are marked interested or not interested, or carry a rating or a note. Those stay for history and the app shows them, once over, only under the С отметкой (marked) filter on the Events page.
7. **The analyser writes only its own columns** (`ANALYSER_COLUMNS` in `server/db_service.py`). Ratings, notes and `status` belong to the owner.
8. **"The same URL" is decided by the SQL function `url_key()`**, in both Node and Python. Do not compare URLs as plain strings.
9. **Only confirmed facts go in.** A date, price or age is stored only when read on the organiser's own page, with the page and the day it was checked. A missing value stays empty. An aggregator's listing is a lead, not a fact. The one exception is an event added by the scout skill: it is stored as the source lists it, with `checkedAt` left empty to mark it as not confirmed (decided by the owner on 2026-12-01).
10. **An event's status is computed in the browser** (`src/timeStatus.js`), not stored and not computed by the API, because API responses are cached for up to a day.
11. **File names must differ by more than letter case.** The owner's Mac ignores case and the server does not. `EventCalendar.jsx` next to `eventCalendar.js` broke the build once.
12. **The repository is public.** No server addresses, logins, tokens or personal data in committed files. Server specifics go in `deploy/SERVER.local.md`. The home address is `HOME_ADDRESS` in `.env`.
13. **Writes to the live API change the owner's real list.** The API has no login, so nothing stops you. Ask first. Running the scout skill is the owner asking for events to be added, so its publish step needs no second question.

## Local development on the owner's Mac

PostgreSQL 16 is installed with Homebrew and is not started at login. Start and stop it by hand:

```bash
LC_ALL=en_US.UTF-8 /opt/homebrew/opt/postgresql@16/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 -l /tmp/postgres-dev.log -w -o "-c listen_addresses=localhost" start
```

```bash
LC_ALL=en_US.UTF-8 /opt/homebrew/opt/postgresql@16/bin/pg_ctl -D /opt/homebrew/var/postgresql@16 stop
```

The dev database is `kinder_activities_dev` (`postgresql://localhost:5432/kinder_activities_dev`). It holds a copy of the live places and some sample events. The `LC_ALL` setting is needed; without it the server refuses to start.

## Known gaps

- The API has no login.
- A SerpAPI key is in the git history (in the removed `server/serp.py`). It counts as leaked until it is revoked at SerpAPI.
- The crawler does not run JavaScript, so sites that render in the browser come back empty.
- The Telegram bot has not been run since the split into places, events and sources. It compiles; treat it as untested.
- Events can only be created through the API. The app shows, rates and removes them but has no form to add one.
- Sources cannot be created directly or linked to a place yet (`sources.placeId` exists, nothing sets it). The same goes for the `watched` flag on places.
- The scout is a first version: the `scout-events` skill collects events from the sources and stores the ones suitable for children, marked as new and not confirmed. Taste is a separate step, the `judge-events` skill, which marks events that do not fit [TASTE.md](TASTE.md) as judged out; its rules come from few marks so far (2026-12-14). A resolver that removes duplicate places does not exist. The old keyword-search pipeline (SerpAPI) was removed, so nothing searches the web for new sources or places.
