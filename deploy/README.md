# Updating the server

How to move the VPS to the places / events / sources version (migrations 001 to 003). The work is done by `deploy/update-vps.sh`; you start it and answer one question.

Everything below is typed **on the server**, in the folder that holds this project (the one with `node-server/` and `.env`).

## What you need to do

### 1. Get the script and look first

```bash
git fetch origin
```

```bash
git show origin/refactor/places-events-storage:deploy/update-vps.sh > /tmp/update-vps.sh
```

```bash
bash /tmp/update-vps.sh --check
```

`--check` changes nothing. It prints:

- the database it will work on and how many rows it has,
- how it found the API and the Telegram bot (systemd service, pm2 process, or "running some other way"),
- the rows that will move to the new **Sources** list, and the rows that are **map-only places**.

Read those two lists. If a row is in the wrong list, stop and say so; nothing has been changed yet.

The script is copied to `/tmp` on purpose: the update switches the code in this folder, and a script must not be replaced while it runs.

### 2. Run the update

```bash
bash /tmp/update-vps.sh refactor/places-events-storage
```

It makes a database backup into `backups/`, then asks you to type `yes`. After that it stops the bot and the API, switches the code, builds, migrates the database, starts everything again and compares the row counts. The app is down for a minute or two.

If the API or the bot is not a systemd service or a pm2 process, the script pauses and asks you to stop and start it by hand. To avoid that, tell it the commands:

```bash
API_STOP='…' API_START='…' BOT_STOP='…' BOT_START='…' bash /tmp/update-vps.sh refactor/places-events-storage
```

### 3. Look at the app

Open the app and reload it once. Check that:

- the list shows your places with their ratings and notes,
- **Sources** in the sidebar lists the calendars and blogs,
- the map shows the same pins as before.

## What changes for you in the app

- **Remove** no longer deletes. Removed entries are in **Removed** in the sidebar and can be restored.
- **Sources** replaces the two "Aggregator" and "Article" buttons. In a row's ⋮ menu, "Move to sources" replaces "Mark as aggregator / article".
- A place added from a Google Maps link alone has no website link; clicking the row opens its details.
- Events are stored (`/api/events`) but not shown in the app yet.

## If something goes wrong

The script stops at the first error and prints what to do. The safe way back is always the same, because the backup was taken before anything changed:

```bash
pg_restore --clean --if-exists --no-owner -d "$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)" backups/kinder-YYYYMMDD-HHMMSS.dump
```

```bash
git checkout main && npm run build
```

Then start the API and the bot the way you normally do. Anything you changed in the app after the update is lost by a restore.

To undo only the table split while keeping edits made since (rarely needed):

```bash
psql "$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)" -c 'DROP TABLE IF EXISTS events'
```

```bash
psql "$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)" -v ON_ERROR_STOP=1 -1 -f db/migrations/002_places_and_sources_down.sql
```

Run both while still on the new code, then `git checkout` the Release A commit and rebuild. Events are lost in that case.

## After it works

Merge the branch into `main` so the server and `main` agree again:

```bash
git checkout main && git merge --ff-only refactor/places-events-storage
```

Do that on your computer and push, then on the server run `git checkout main && git pull`. No rebuild or restart is needed, because the code is identical.

## Still open

- The API has no login. Anyone with the link can edit or remove entries.
- The search key in `server/serp.py` is in the repository.
