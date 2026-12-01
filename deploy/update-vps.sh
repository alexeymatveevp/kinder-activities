#!/usr/bin/env bash
# Updates this checkout on the server to a new version, with a database
# backup first. Run it from the repository root ON THE SERVER:
#
#   bash update-vps.sh --check                 # look only, change nothing
#   bash update-vps.sh <branch-or-tag>         # back up, update, verify
#   bash update-vps.sh --restore <backup-file> # put the database back
#
# Run a copy from outside the checkout (see deploy/README.md): the update
# switches the code in this folder, and a script must not change while it runs.
#
# What the update does, in order:
#   1. pre-flight checks (tools, versions, how the API and the bot are run)
#   2. pg_dump of the database into ./backups/
#   3. shows which rows the migrations will treat specially and asks to confirm
#   4. stops the bot and the API
#   5. git fetch + checkout of the requested version
#   6. npm install, npm run build
#   7. database migrations (each one is a transaction)
#   8. starts the API, then the bot
#   9. compares row counts before and after, and prints how to roll back
#
# The script finds the API and the bot as systemd services or pm2 processes.
# If they are run some other way, set these before calling it:
#   API_STOP, API_START, BOT_STOP, BOT_START   (shell commands)

set -euo pipefail

MODE="update"
TARGET=""
USAGE="Usage: bash update-vps.sh --check | <branch-or-tag> | --restore <backup-file>"
case "${1:-}" in
  --check) MODE="check" ;;
  --restore) MODE="restore"; TARGET="${2:-}"; [ -n "$TARGET" ] || { echo "$USAGE" >&2; exit 2; } ;;
  "") echo "$USAGE" >&2; exit 2 ;;
  *) TARGET="$1" ;;
esac

say()  { printf '\n\033[1m== %s\033[0m\n' "$*"; }
info() { printf '   %s\n' "$*"; }
fail() { printf '\n\033[31mSTOPPED: %s\033[0m\n' "$*" >&2; exit 1; }

[ -f node-server/server.js ] || fail "Run this from the repository root (node-server/server.js not found here)."
[ -f .env ] || fail ".env not found in $(pwd)."

# DATABASE_URL from .env, without printing it.
DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
[ -n "$DATABASE_URL" ] || fail "DATABASE_URL is not set in .env."
export DATABASE_URL
DB_LABEL="$(printf '%s' "$DATABASE_URL" | sed -E 's#^[a-z]+://([^@/]*@)?##')"

sql() { psql "$DATABASE_URL" -X -At -v ON_ERROR_STOP=1 -c "$1"; }

# ---------------------------------------------------------------------------
# --restore <backup-file>: put this app's tables back as they were in a backup
# made by this script. Only this app's tables are touched.
# ---------------------------------------------------------------------------
if [ "$MODE" = "restore" ]; then
  for tool in psql pg_restore; do
    command -v "$tool" >/dev/null || fail "'$tool' is not installed or not on PATH."
  done
  [ -s "$TARGET" ] || fail "Backup file '$TARGET' not found or empty."
  if pgrep -f "node-server/server.js" >/dev/null 2>&1; then
    fail "The API is running. Stop the API and the bot first, then run this again."
  fi
  say "Restore $TARGET into $DB_LABEL"
  info "The backup contains: $(pg_restore -l "$TARGET" | awk '$4 == "TABLE" && $5 == "DATA" {print $7}' | paste -sd ' ' -)"
  info "Everything changed in the app since that backup will be lost."
  read -r -p "   Type yes to continue: " answer
  [ "$answer" = "yes" ] || fail "Cancelled by you; nothing was changed."
  # Remove this app's tables in whatever shape they are now, then load the
  # backup. url_key() is kept only if the backup's tables use it.
  sql 'DROP TABLE IF EXISTS events, sources, links, places, activities, schema_migrations CASCADE' >/dev/null
  if ! pg_restore -l "$TARGET" | grep -q "url_key"; then
    sql 'DROP FUNCTION IF EXISTS url_key(TEXT)' >/dev/null
  fi
  pg_restore --no-owner --exit-on-error -d "$DATABASE_URL" "$TARGET"
  say "Restored"
  for table in activities places sources links events; do
    if [ "$(sql "select to_regclass('public.$table') is not null")" = "t" ]; then
      info "$table: $(sql "select count(*) from $table") rows"
    fi
  done
  info "Now check out the matching code version, run 'npm run build', and start the API and the bot."
  exit 0
fi

# ---------------------------------------------------------------------------
say "1. Pre-flight"
# ---------------------------------------------------------------------------
for tool in git node npm psql pg_dump curl; do
  command -v "$tool" >/dev/null || fail "'$tool' is not installed or not on PATH."
done
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 18 ] || fail "Node $NODE_MAJOR is too old; version 18 or newer is needed."
[ -x server/venv/bin/python ] || fail "server/venv/bin/python not found (the Python virtual environment)."

info "directory : $(pwd)"
info "database  : $DB_LABEL"
info "now on    : $(git rev-parse --abbrev-ref HEAD) @ $(git rev-parse --short HEAD)"
info "node      : $(node -v)   postgres client: $(psql --version | awk '{print $3}')"
sql 'select 1' >/dev/null || fail "Cannot connect to the database."

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  git status --short --untracked-files=no
  fail "There are uncommitted changes to tracked files here. Commit, stash or discard them first."
fi

# What does the database look like now?
HAS_ACTIVITIES="$(sql "select to_regclass('public.activities') is not null")"
HAS_PLACES="$(sql "select to_regclass('public.places') is not null")"
HAS_MIGRATIONS="$(sql "select to_regclass('public.schema_migrations') is not null")"
HAS_LINKS="$(sql "select to_regclass('public.links') is not null")"
# Rows only ever move between places, sources and links, so their sum must
# be the same before and after an update.
if [ "$HAS_PLACES" = "t" ]; then
  BEFORE_TOTAL="$(sql 'select (select count(*) from places) + (select count(*) from sources)')"
  if [ "$HAS_LINKS" = "t" ]; then
    BEFORE_TOTAL="$((BEFORE_TOTAL + $(sql 'select count(*) from links')))"
  fi
  info "schema    : already migrated (places + sources + links = $BEFORE_TOTAL rows)"
elif [ "$HAS_ACTIVITIES" = "t" ]; then
  BEFORE_TOTAL="$(sql 'select count(*) from activities')"
  info "schema    : original, activities has $BEFORE_TOTAL rows"
else
  fail "Neither an 'activities' nor a 'places' table exists in this database."
fi
APPLIED_SQL="select coalesce(string_agg(\"version\", ', ' order by \"version\"), 'none') from schema_migrations"
[ "$HAS_MIGRATIONS" = "t" ] && info "migrations: $(sql "$APPLIED_SQL")"

# How are the API and the bot run?
# Finds the systemd service whose definition contains the given text AND
# names this checkout. Other apps on the same server run similar commands
# (another bot.py, another "serve -s dist"), and those must not be touched.
find_systemd_unit() {
  command -v systemctl >/dev/null || return 0
  local here definition
  here="$(pwd)"
  systemctl list-unit-files --type=service --no-legend 2>/dev/null | awk '{print $1}' | while read -r unit; do
    definition="$(systemctl cat "$unit" 2>/dev/null || true)"
    if printf '%s' "$definition" | grep -q "$1" && printf '%s' "$definition" | grep -q "$here"; then
      echo "$unit"
      break
    fi
  done
}
find_pm2_name() {
  command -v pm2 >/dev/null || return 0
  pm2 jlist 2>/dev/null | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      try {
        const hit = JSON.parse(s).find((p) => JSON.stringify([p.pm2_env?.pm_exec_path, p.pm2_env?.args]).includes(process.argv[1]));
        if (hit) console.log(hit.name);
      } catch { /* pm2 not in use */ }
    })' "$1"
}
resolve_service() { # $1 = label, $2 = pattern in the command line, sets <LABEL>_STOP / <LABEL>_START
  local label="$1" pattern="$2" stop_var="$1_STOP" start_var="$1_START" unit name
  if [ -n "${!stop_var:-}" ] && [ -n "${!start_var:-}" ]; then
    info "$label       : using the commands given in $stop_var / $start_var"; return
  fi
  unit="$(find_systemd_unit "$pattern")"
  if [ -n "$unit" ]; then
    printf -v "$stop_var" 'systemctl stop %s' "$unit"; printf -v "$start_var" 'systemctl start %s' "$unit"
    info "$label       : systemd service $unit ($(systemctl is-active "$unit" 2>/dev/null || true))"; return
  fi
  name="$(find_pm2_name "$pattern")"
  if [ -n "$name" ]; then
    printf -v "$stop_var" 'pm2 stop %s' "$name"; printf -v "$start_var" 'pm2 start %s' "$name"
    info "$label       : pm2 process $name"; return
  fi
  if pgrep -f "$pattern" >/dev/null 2>&1; then
    info "$label       : RUNNING, but not as a systemd service or pm2 process:"
    pgrep -af "$pattern" | sed 's/^/                 /'
    printf -v "$stop_var" '%s' "MANUAL"; printf -v "$start_var" '%s' "MANUAL"
  else
    info "$label       : not running"
    printf -v "$stop_var" '%s' "NONE"; printf -v "$start_var" '%s' "NONE"
  fi
}
resolve_service API "node-server/server.js"
resolve_service BOT "bot.py"

API_PORT=3002
if curl -fsS -o /dev/null --max-time 5 "http://localhost:$API_PORT/api/places" 2>/dev/null \
   || curl -fsS -o /dev/null --max-time 5 "http://localhost:$API_PORT/api/activities" 2>/dev/null; then
  info "API check : answering on port $API_PORT"
else
  info "API check : not answering on port $API_PORT"
fi

# Rows the migrations treat specially. Shown so a wrong match is caught by eye.
if [ "$HAS_ACTIVITIES" = "t" ] && [ "$HAS_PLACES" != "t" ]; then
  say "Rows that will move to the new 'sources' list (category aggregator or article)"
  sql "select '   - ' || \"shortName\" || '  <' || left(\"url\", 60) || '>' from activities where \"category\" in ('aggregator','article') order by 1"
  say "Rows that are map-only places (their Google Maps link is used as the url today)"
  sql "select '   - ' || \"shortName\" from activities where \"url\" ~* '^https?://(maps\\.app\\.goo\\.gl/|goo\\.gl/maps|maps\\.google\\.[a-z.]{2,6}(/|\$)|([a-z0-9-]+\\.)*google\\.[a-z.]{2,6}/maps)' order by 1"
fi
if [ "$HAS_PLACES" = "t" ] && [ "$HAS_LINKS" != "t" ]; then
  say "Rows that will move to the new 'links' list (see db/migrations/004_links.sql)"
  NAMED_LINKS="url_key('https://www.spielplatz-muenchen.de/'), url_key('https://www.familienzentrum-muenchen.de/')"
  sql "select '   - source: ' || \"name\" || '  <' || left(\"url\", 60) || '>' from sources where url_key(\"url\") in ($NAMED_LINKS) order by 1"
  sql "select '   - place:  ' || \"shortName\" || '  <' || left(\"url\", 60) || '>' from places where url_key(\"url\") in ($NAMED_LINKS) order by 1"
fi

if [ "$MODE" = "check" ]; then
  say "Check finished. Nothing was changed."
  exit 0
fi

# ---------------------------------------------------------------------------
say "2. Database backup"
# ---------------------------------------------------------------------------
mkdir -p backups
BACKUP="backups/kinder-$(date +%Y%m%d-%H%M%S).dump"
# Only this app's tables, so a restore can never touch anything else that
# might live in the same database.
BACKUP_TABLES=()
for table in activities places sources links events schema_migrations; do
  if [ "$(sql "select to_regclass('public.$table') is not null")" = "t" ]; then
    BACKUP_TABLES+=(-t "public.$table")
  fi
done
pg_dump "$DATABASE_URL" -Fc "${BACKUP_TABLES[@]}" -f "$BACKUP" || fail "pg_dump failed; nothing was changed."
[ -s "$BACKUP" ] || fail "The backup file is empty; nothing was changed."
info "saved $BACKUP ($(du -h "$BACKUP" | cut -f1 | tr -d ' '))"
PREVIOUS_COMMIT="$(git rev-parse HEAD)"

say "3. Confirm"
info "About to update $(pwd) to '$TARGET' and migrate database $DB_LABEL."
info "The API and the bot will be down for a minute or two."
read -r -p "   Type yes to continue: " answer
[ "$answer" = "yes" ] || fail "Cancelled by you; nothing was changed (the backup stays in $BACKUP)."

# ---------------------------------------------------------------------------
say "4. Stop the bot and the API"
# ---------------------------------------------------------------------------
run_or_ask() { # $1 = command or MANUAL/NONE, $2 = what to tell the user
  case "$1" in
    NONE) info "nothing to do: $2 was not running" ;;
    MANUAL) read -r -p "   Please $2 now, then press Enter. " _ ;;
    *) info "\$ $1"; bash -c "$1" ;;
  esac
}
run_or_ask "$BOT_STOP" "stop the Telegram bot"
run_or_ask "$API_STOP" "stop the API (node node-server/server.js)"
sleep 1
if pgrep -f "node-server/server.js" >/dev/null 2>&1; then fail "The API is still running. Stop it and run this script again."; fi

# From here on, a failure leaves the services stopped; say how to get back.
on_error() {
  printf '\n\033[31mThe update failed in the step above.\033[0m\n' >&2
  cat >&2 <<EOF
   The API and the bot are stopped. Each migration is a transaction, so a
   failed one changed nothing in the database.
   Way back to exactly where you were (restores the backup, then the
   previous code):
     bash "$0" --restore $BACKUP
     git checkout $PREVIOUS_COMMIT && npm run build
   then start the API and the bot as usual. More detail: deploy/README.md
EOF
}
trap on_error ERR

# ---------------------------------------------------------------------------
say "5. Get the new version"
# ---------------------------------------------------------------------------
git fetch --prune origin
if git show-ref --verify --quiet "refs/remotes/origin/$TARGET"; then
  git checkout -B "$TARGET" "origin/$TARGET"
else
  git checkout "$TARGET"
fi
info "now on $(git rev-parse --abbrev-ref HEAD) @ $(git rev-parse --short HEAD)"

say "6. Install and build"
# npm ci installs exactly what the lock files say and never rewrites them
# (npm install did, which left uncommitted changes behind on the server).
npm ci --no-audit --no-fund
(cd node-server && npm ci --no-audit --no-fund)
npm run build
server/venv/bin/pip install -q -r server/requirements.txt

# The server's own daily job (see deploy/README.md) also does the two steps
# below; they are repeated here so a manual update leaves the same result.
#
# 1. The web server serves the PWA manifest from an override directory, with
#    its paths rewritten to the sub-path the app is served under.
OVERRIDES="${MANIFEST_OVERRIDES_DIR:-/srv/kinder-activities-overrides}"
BASE_PATH="$(grep -E '^VITE_BASE_PATH=' .env | tail -1 | cut -d= -f2- | tr -d '"'"'"' /')"
if [ -d "$OVERRIDES" ] && [ -n "$BASE_PATH" ] && command -v jq >/dev/null; then
  jq --arg base "/$BASE_PATH/" \
    '.start_url = $base | .scope = $base | .icons |= map(.src |= sub("^/"; $base))' \
    dist/manifest.webmanifest > "$OVERRIDES/manifest.webmanifest"
  info "manifest override written to $OVERRIDES"
fi

# ---------------------------------------------------------------------------
say "7. Migrate the database"
# ---------------------------------------------------------------------------
npm run --silent migrate

say "8. Start the API, then the bot"
run_or_ask "$API_START" "start the API (node node-server/server.js)"
for _ in $(seq 1 20); do
  curl -fsS -o /dev/null --max-time 3 "http://localhost:$API_PORT/api/places" 2>/dev/null && break
  sleep 1
done
curl -fsS -o /dev/null --max-time 5 "http://localhost:$API_PORT/api/places" || fail "The API did not come up on port $API_PORT. Check its log."
run_or_ask "$BOT_START" "start the Telegram bot"
# 2. The static file server for dist/ is restarted so it picks up the build.
WEB_UNIT="$(find_systemd_unit "serve -s dist")"
if [ -n "$WEB_UNIT" ]; then
  info "\$ systemctl restart $WEB_UNIT"
  systemctl restart "$WEB_UNIT"
fi
trap - ERR

# ---------------------------------------------------------------------------
say "9. Verify"
# ---------------------------------------------------------------------------
PLACES="$(sql 'select count(*) from places')"
SOURCES="$(sql 'select count(*) from sources')"
LINKS="$(sql 'select count(*) from links')"
EVENTS="$(sql 'select count(*) from events')"
MAP_ONLY="$(sql 'select count(*) from places where "url" is null')"
info "before: $BEFORE_TOTAL rows   after: $PLACES places + $SOURCES sources + $LINKS links = $((PLACES + SOURCES + LINKS))   ($MAP_ONLY map-only places, $EVENTS events)"
info "migrations applied: $(sql "$APPLIED_SQL")"
[ "$((PLACES + SOURCES + LINKS))" -eq "$BEFORE_TOTAL" ] || fail "Row counts differ. The backup is in $BACKUP; see the rollback notes in deploy/README.md."
API_PLACES="$(curl -fsS --max-time 10 "http://localhost:$API_PORT/api/places" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).length))')"
info "API answers with $API_PLACES active places."

say "Done. Open the app and reload it once."
info "Backup kept in $BACKUP. Previous version was $PREVIOUS_COMMIT."
info "Rollback instructions: deploy/README.md"
