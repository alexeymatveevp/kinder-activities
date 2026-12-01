# Kinder Activities

A tool to discover and catalogue kid-friendly activities in Munich and Bavaria. Combines Google search, web crawling, and LLM analysis.

Self-hosted: a React frontend served by any static-file host, a small Express API (Node), and a **PostgreSQL** database.

Agents and new contributors: start with [AGENTS.md](AGENTS.md). The running server and how to deploy to it are described in [deploy/README.md](deploy/README.md).

## Quick Start

### 1. Install dependencies

```bash
# Node deps (root + API server)
npm install
cd node-server && npm install && cd ..

# Python deps (for the enrichment pipeline and Telegram bot)
cd server && python -m venv venv && source venv/bin/activate && pip install -r requirements.txt && cd ..
```

### 2. Configure environment

Copy `env.example` to `.env` and fill in the keys you need:

```bash
cp env.example .env
```

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | PostgreSQL connection string. Required by both the Node API and the Python services. |
| `OPENAI_API_KEY` | Required for LLM analysis (`analyse`, `analyse-all`, `bot`) |
| `TELEGRAM_BOT_TOKEN` | Required for `npm run bot` |
| `VITE_BASE_PATH` | Optional sub-path the frontend is served under (e.g. `kinder-activities`) |

Spin up a local Postgres (e.g. `brew install postgresql@16 && brew services start postgresql@16`), then:

```bash
createuser kinder
createdb -O kinder kinder_activities_dev
```

and set `DATABASE_URL=postgresql://kinder@localhost:5432/kinder_activities_dev` in `.env`.

The schema lives in `db/migrations/*.sql`. The Node API applies any new migration before it starts listening (or run `npm run migrate` by hand). The Python services never change the schema; they only check that it is recent enough, so start the API once before the bot or the enrichment scripts.

### 3. Run locally

```bash
# Starts both the Express API (:3002) and the Vite dev server
npm run dev:all
```

Open http://localhost:5173.

The schema is created by the migrations when the API starts; populate the DB via the enrichment pipeline (`npm run run`) or the Telegram bot.

## Deployment (self-host)

The owner's server is already set up; see [deploy/README.md](deploy/README.md) for how it is laid out and how to update it. For a new machine, a minimal deployment on any Linux VPS:

1. Copy the repo to the server (git clone or rsync).
2. `npm install` at the root and in `node-server/`.
3. `npm run build` — outputs static files to `dist/`.
4. Install Postgres on the VPS (`apt install postgresql`) and create a DB + user.
5. Set `DATABASE_URL` in `.env`.
6. Run the API server as a long-lived process (systemd, pm2, etc.):
   ```bash
   node node-server/server.js   # applies db/migrations, then listens on :3002
   ```
   When updating an existing install, take a `pg_dump` first, then restart the API before the bot.
7. Configure a reverse proxy (nginx / Caddy) to serve `dist/` as static files and proxy `/api/*` → `http://localhost:3002`.

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev:all` | Start API server + Vite frontend together |
| `npm run dev` | Vite frontend only |
| `npm run server` | Express API server only (:3002) |
| `npm run migrate` | Apply pending database migrations without starting the API |
| `npm test` | Unit tests for the event status logic (`src/timeStatus.js`) |
| `npm run build` | Build the frontend for production |
| `npm run preview` | Preview a production build locally |

### Data enrichment (Python)

All enrichment scripts write directly to Postgres via `server/db_service.py`.

| Command | Description |
|---------|-------------|
| `npm run run` | **Full pipeline** — runs all steps below in order |
| `npm run search` | Search Google for new activity URLs |
| `npm run merge-serp` | Merge search results into `data/all-urls.json` |
| `npm run check-alive` | Check URL availability & content types |
| `npm run analyse-all` | Analyse new URLs with the LLM, save to Postgres |
| `npm run analyse <url>` | Analyse a single URL |
| `npm run crawl <url>` | Debug: show raw crawler output |
| `npm run bot` | Start the Telegram bot |

## Data Files

| Path | Purpose |
|------|---------|
| Postgres `places`, `events`, `sources` | Source of truth — see [DATA_FLOW.md](DATA_FLOW.md) for the schema and [RESEARCH_CRITERIA.md](RESEARCH_CRITERIA.md) for what belongs in it |
| `data/all-urls.json` | All discovered URLs with status |
| `data/serp/` | Raw Google search results |

## Architecture

```
┌──────────────────────────────────────────────────────────────┐
│                          Browser                              │
│                    React frontend (Vite)                      │
└──────────────────────────┬───────────────────────────────────┘
                           │  /api/*
                           ▼
┌──────────────────────────────────────────────────────────────┐
│            Express API (node-server/server.js :3002)          │
│                       pg → PostgreSQL                         │
└──────────────────────────┬───────────────────────────────────┘
                           │
                           ▼
               ┌───────────────────────┐
               │      PostgreSQL       │ ◀──── Python enrichment
               │ places/events/sources │       (serp → crawl → LLM)
               └───────────────────────┘ ◀──── Telegram bot (bot.py)
```

See [DATA_FLOW.md](DATA_FLOW.md) for the full pipeline and schema.

## Environment Variables

| Variable | Description |
|----------|-------------|
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `OPENAI_API_KEY` | OpenAI API key (required for LLM analysis) |
| `TELEGRAM_BOT_TOKEN` | Telegram bot token (required for `npm run bot`) |
| `VITE_BASE_PATH` | Sub-path the web app is served under (e.g. `kinder-activities`) |
