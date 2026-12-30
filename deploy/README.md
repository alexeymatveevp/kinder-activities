# Server and deployment

Everything about the machine the app runs on: where things are, how a new version gets there, how to look at it, and how to go back.

The server's address, the login and the public URLs are **not in this file**, because this repository is public. They are in `deploy/SERVER.local.md`, which is not committed. In the commands below, `$SERVER` stands for the SSH target from that file.

## At a glance

- **Pushing to `main` deploys.** A timer on the server pulls `main` every day at 06:00 (server time, CET), rebuilds and restarts everything. Nothing else is needed for an ordinary change.
- **To deploy now, or with a database backup**, run `deploy/update-vps.sh` on the server (see below).
- **The server must stay on `main`** with no local edits. The daily job does `git reset --hard origin/main`, so anything else is wiped at 06:00, and a server left on another branch would be switched back under a possibly migrated database.

## Where things are on the server

| What | Where |
|---|---|
| Checkout of this repository | `/root/kinder-activities`, branch `main`, remote `origin` over HTTPS |
| Settings and secrets | `/root/kinder-activities/.env` (see README.md for the variables) |
| Built frontend | `/root/kinder-activities/dist` |
| Pipeline data files | `/root/kinder-activities/data` (not in git) |
| Database backups made by `update-vps.sh` | `/root/kinder-activities/backups` (not in git) |
| Database | PostgreSQL 16 on localhost, database `kinder_activities`, user `kinder` (owner of the tables) |
| Daily update script | `/root/bin/kinder-activities-update.sh` (lives on the server only) |
| Listen-on-localhost preload | `/root/bin/force-localhost.cjs` |
| Web server config | `/etc/caddy/Caddyfile` (shared with other apps on the machine) |
| PWA manifest override | `/srv/kinder-activities-overrides/manifest.webmanifest` |
| systemd units | `/etc/systemd/system/kinder-activities-*.service` and `.timer` |

The machine runs Ubuntu 24.04 with Node 20, Python 3.12 and Caddy 2.

## Services

| Unit | What it runs | Port |
|---|---|---|
| `kinder-activities-api.service` | `node -r /root/bin/force-localhost.cjs node-server/server.js`. Applies pending database migrations, then serves the API | 127.0.0.1:3002 |
| `kinder-activities-web.service` | `serve -s dist`: the built frontend as static files | 127.0.0.1:8081 |
| `kinder-activities-bot.service` | `server/venv/bin/python server/bot.py`: the Telegram bot | none |
| `kinder-activities-update.timer` | Starts `kinder-activities-update.service` daily at 06:00 | |

Nothing listens on a public interface directly. Caddy terminates HTTPS and forwards:

- `/kinder-activities/api/*` to the API, with the `/kinder-activities` prefix removed;
- `/kinder-activities/*` to the static file server, prefix removed;
- the PWA manifest from the override directory, so its paths carry the `/kinder-activities/` prefix.

The app is built for that sub-path through `VITE_BASE_PATH=kinder-activities` in `.env`.

## How a new version gets there

### Automatically, every morning

`/root/bin/kinder-activities-update.sh` runs at 06:00:

1. `git fetch`, then `git reset --hard` to `origin/main` if it moved.
2. `npm ci` in the root and in `node-server/`, then `npm run build`.
3. `pip install -r server/requirements.txt` into `server/venv`.
4. Regenerates the manifest override from `dist/manifest.webmanifest`.
5. Restarts the API, the static server and the bot. The API applies any new file in `db/migrations` as it starts.

It runs even when nothing changed. It takes **no database backup**. So a change that includes a migration should not be left to the timer: deploy it by hand with the script below, which backs up first.

### By hand, with a backup

`deploy/update-vps.sh` does the same and adds a backup, a confirmation, a check of the result and a way back. Run a copy from outside the checkout, because the update replaces the files in it:

```bash
ssh $SERVER
```

```bash
cd /root/kinder-activities && git fetch origin && git show origin/main:deploy/update-vps.sh > /tmp/update-vps.sh
```

```bash
bash /tmp/update-vps.sh --check
```

```bash
bash /tmp/update-vps.sh main
```

- `--check` changes nothing. It prints the database it will use, the row counts, the migrations applied and how it found the services.
- The update makes a `pg_dump` of this app's tables into `backups/`, asks for `yes`, stops the bot and the API, switches the code, builds, migrates, starts everything and compares row counts. The app is down for a minute or two.
- From another machine, without an interactive shell: `ssh $SERVER 'cd /root/kinder-activities && git fetch -q origin && git show origin/main:deploy/update-vps.sh > /tmp/update-vps.sh && echo yes | bash /tmp/update-vps.sh main'`.

After a deploy, the app may show the cached previous version for a few seconds when opened, then reloads itself; an app that stays open updates when it goes to the background (`src/reloadOnUpdate.js`).

## Going back

With the API and the bot stopped (`systemctl stop kinder-activities-api kinder-activities-bot`):

```bash
bash /tmp/update-vps.sh --restore backups/kinder-YYYYMMDD-HHMMSS.dump
```

```bash
git checkout <the commit that was running> && npm run build
```

Then start the services again.

- The restore removes this app's tables in whatever state they are and loads them from the backup. Nothing else in the database is touched. Everything changed in the app since the backup is lost.
- **`main` on GitHub has to go back too** (revert the commits and push), or the 06:00 job will bring the new code back onto the restored database.
- To undo only the split into `places` and `sources` while keeping later edits, there is `db/migrations/002_places_and_sources_down.sql`; read its header first. `004_links_down.sql` does the same for useful links.

## Looking at the running system

```bash
systemctl status kinder-activities-api kinder-activities-web kinder-activities-bot
```

```bash
journalctl -u kinder-activities-api -n 50 --no-pager
```

```bash
journalctl -u kinder-activities-update --since "2 days ago" --no-pager | grep -E "starting update|update complete|rror"
```

```bash
systemctl list-timers kinder-activities-update.timer
```

The database, from the checkout:

```bash
psql "$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)" -c 'select count(*) from places'
```

There is also a web UI for the database (pgweb) behind a password; its address is in `deploy/SERVER.local.md`.

## Things that look odd but are known

- **The Caddyfile still has rewrites from `/.netlify/functions/...` to `/api/activities...`.** They date from when the app ran on Netlify. Those API routes no longer exist; the rewrites are dead and can be removed.
- **`.env` on the server has `KINDER_DB_PATH` and `KINDER_SQLITE_PATH`.** They are left over from the SQLite version; nothing reads them.
- **The daily script creates `data/data.json` if it is missing.** Nothing reads that file, or anything else in `data/`, any more.
- **`npm ci` on the server reports vulnerable packages.** They are in the build tooling; nobody has reviewed them.

## Open issues

- The API has no login. Anyone who knows the address can read, edit and remove entries, and trigger analyser runs that cost money.
- A SerpAPI key is in the git history of a public repository (in the removed `server/serp.py`). It counts as leaked until it is revoked at SerpAPI.
- The daily job takes no backup before it applies migrations.
