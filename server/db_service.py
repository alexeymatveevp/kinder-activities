"""PostgreSQL storage for places, used by data_service.py.

The schema is owned by db/migrations and applied by the Node API
(node-server/migrate.js). This module never creates or alters tables; it only
checks that the schema is recent enough.
"""
import json
import os
from datetime import date
from pathlib import Path
from typing import Optional

import psycopg
from psycopg.rows import dict_row
from dotenv import load_dotenv

_REPO_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(_REPO_ROOT / '.env')

_DATABASE_URL = os.getenv('DATABASE_URL')
if not _DATABASE_URL:
    raise RuntimeError(
        'DATABASE_URL is not set. Add it to .env (e.g. '
        'postgresql://user:pass@localhost:5432/kinder_activities).'
    )

# Identifiers stay camelCase, double-quoted everywhere — matches the JSON
# shape served to the frontend.
TABLE = 'places'

# Lowest migration this code needs (see db/migrations).
REQUIRED_SCHEMA_VERSION = '002'

# Columns the analyser pipeline may write. Everything the user owns
# (userRating, userComment, status, ...) is deliberately absent, so a crawl
# can never overwrite an edit made in the app meanwhile.
ANALYSER_COLUMNS = (
    'shortName', 'category', 'openHours', 'address', 'googleMapsLink',
    'services', 'description', 'price', 'drivingMinutes', 'transitMinutes',
    'distanceKm', 'ageMin', 'ageNote', 'alive',
)

_OPTIONAL_STRING_FIELDS = (
    'category', 'openHours', 'address', 'googleMapsLink', 'description',
    'userComment', 'price', 'ageNote', 'indoorOutdoor', 'bookingNote',
    'checkedAt', 'rejectedAt',
)

_conn: Optional[psycopg.Connection] = None
_schema_checked: bool = False


def _check_schema(conn: psycopg.Connection) -> None:
    """Fail early, with instructions, if the migrations have not been applied."""
    global _schema_checked
    if _schema_checked:
        return
    try:
        with conn.cursor() as cur:
            cur.execute('SELECT max("version") AS v FROM schema_migrations')
            row = cur.fetchone()
        current = (row or {}).get('v')
    except psycopg.errors.UndefinedTable:
        conn.rollback()
        current = None
    else:
        conn.commit()
    if current is None or current < REQUIRED_SCHEMA_VERSION:
        raise RuntimeError(
            f'Database schema is at version {current or "none"}, but this code needs '
            f'{REQUIRED_SCHEMA_VERSION}. Start the API once, or run '
            f'`node node-server/migrate.js`, to apply db/migrations.'
        )
    _schema_checked = True


def _get_conn() -> psycopg.Connection:
    global _conn
    if _conn is not None and not _conn.closed:
        return _conn
    _conn = psycopg.connect(_DATABASE_URL, row_factory=dict_row)
    _check_schema(_conn)
    return _conn


def clear_cache():
    """Close and clear the cached connection (tests / long-running processes)."""
    global _conn, _schema_checked
    if _conn is not None and not _conn.closed:
        _conn.close()
    _conn = None
    _schema_checked = False


def _row_to_activity(row: Optional[dict]) -> Optional[dict]:
    if row is None or row.get('id') is None:
        return None

    activity = {
        'id': int(row['id']),
        'url': row['url'] or None,
        'shortName': row['shortName'] or '',
        'alive': bool(row['alive']),
        'status': row.get('status') or 'active',
        'createdAt': row['createdAt'] or '',
        'lastUpdated': row['lastUpdated'] or '',
    }

    for field in _OPTIONAL_STRING_FIELDS:
        value = row.get(field)
        if value:
            activity[field] = value

    services = row.get('services')
    if services:
        try:
            activity['services'] = json.loads(services)
        except (json.JSONDecodeError, TypeError):
            activity['services'] = [s.strip() for s in services.split(',')]

    for field in ('userRating', 'drivingMinutes', 'transitMinutes', 'ageMin'):
        if row.get(field) is not None:
            activity[field] = int(row[field])
    if row.get('distanceKm') is not None:
        activity['distanceKm'] = float(row['distanceKm'])
    if row.get('watched'):
        activity['watched'] = True

    return activity


def _encode(field: str, value):
    """Convert a Python value to what the column stores."""
    if field == 'services':
        if isinstance(value, list):
            return json.dumps(value)
        return str(value) if value else None
    if field == 'alive':
        return False if value is False else True
    if value == '':
        return None
    return value


def load_all_activities(include_rejected: bool = False) -> list[dict]:
    """Return the places. Rejected ones are hidden unless asked for."""
    conn = _get_conn()
    with conn.cursor() as cur:
        if include_rejected:
            cur.execute(f'SELECT * FROM {TABLE}')
        else:
            cur.execute(f'SELECT * FROM {TABLE} WHERE "status" = %s', ('active',))
        rows = cur.fetchall()
    conn.commit()
    return [a for a in (_row_to_activity(r) for r in rows) if a]


def get_activity_by_id(place_id: int) -> Optional[dict]:
    conn = _get_conn()
    with conn.cursor() as cur:
        cur.execute(f'SELECT * FROM {TABLE} WHERE "id" = %s', (place_id,))
        row = cur.fetchone()
    conn.commit()
    return _row_to_activity(row) if row else None


def get_activity_by_url(url: str) -> Optional[dict]:
    """Find a place by URL, whatever its status.

    http/https, a leading "www." and trailing slashes are ignored (the
    url_key() SQL function is the single definition, shared with Node).
    """
    conn = _get_conn()
    with conn.cursor() as cur:
        cur.execute(f'SELECT * FROM {TABLE} WHERE url_key("url") = url_key(%s)', (url,))
        row = cur.fetchone()
    conn.commit()
    return _row_to_activity(row) if row else None


def get_activity_by_maps_link(link: str) -> Optional[dict]:
    """Find a map-only place (one without a website) by its Google Maps link."""
    conn = _get_conn()
    with conn.cursor() as cur:
        cur.execute(
            f'SELECT * FROM {TABLE} WHERE "url" IS NULL AND "googleMapsLink" = %s',
            (link,),
        )
        row = cur.fetchone()
    conn.commit()
    return _row_to_activity(row) if row else None


def is_source_url(url: str) -> bool:
    """True if the URL is saved as a source (calendar, blog, aggregator)."""
    conn = _get_conn()
    with conn.cursor() as cur:
        cur.execute('SELECT 1 FROM sources WHERE url_key("url") = url_key(%s)', (url,))
        found = cur.fetchone() is not None
    conn.commit()
    return found


def insert_activity(activity: dict) -> dict:
    """Insert a new place from the given fields and return the stored row."""
    today = date.today().isoformat()
    values = {'url': activity.get('url') or None, 'createdAt': today, 'lastUpdated': today}
    for field in ANALYSER_COLUMNS:
        if field in activity:
            values[field] = _encode(field, activity[field])
    values.setdefault('shortName', '')

    columns = ', '.join(f'"{c}"' for c in values)
    placeholders = ', '.join(f'%({c})s' for c in values)
    conn = _get_conn()
    with conn.cursor() as cur:
        cur.execute(
            f'INSERT INTO {TABLE} ({columns}) VALUES ({placeholders}) RETURNING *',
            values,
        )
        row = cur.fetchone()
    conn.commit()
    return _row_to_activity(row)


def update_analysed_fields(place_id: int, fields: dict) -> Optional[dict]:
    """Update only analyser-owned columns that are present in `fields`.

    A key that is absent keeps its stored value (this is how Reanalyse
    preserves a hand-edited name or category). User-owned columns and
    `status` can't be written through this function.
    """
    sets = []
    params: list = []
    for field in ANALYSER_COLUMNS:
        if field in fields:
            sets.append(f'"{field}" = %s')
            params.append(_encode(field, fields[field]))
    sets.append('"lastUpdated" = %s')
    params.append(date.today().isoformat())
    params.append(place_id)

    conn = _get_conn()
    with conn.cursor() as cur:
        cur.execute(
            f'UPDATE {TABLE} SET {", ".join(sets)} WHERE "id" = %s RETURNING *',
            params,
        )
        row = cur.fetchone()
    conn.commit()
    return _row_to_activity(row) if row else None


def restore_activity(place_id: int) -> Optional[dict]:
    """Bring a rejected place back. Only for adds the owner made by hand."""
    conn = _get_conn()
    with conn.cursor() as cur:
        cur.execute(
            f'UPDATE {TABLE} SET "status" = %s, "rejectedAt" = NULL, "lastUpdated" = %s '
            f'WHERE "id" = %s RETURNING *',
            ('active', date.today().isoformat(), place_id),
        )
        row = cur.fetchone()
    conn.commit()
    return _row_to_activity(row) if row else None


def save_or_update_activity(
    activity: dict,
    place_id: Optional[int] = None,
    restore: bool = False,
) -> tuple[bool, dict, bool]:
    """Save analysed fields for a place. Returns (success, place, is_update).

    The target row is `place_id` when given, otherwise the row with the same
    URL, or for a map-only place (no URL) the row with the same Google Maps
    link. If there is none, a new place is inserted. With `restore=True` a
    rejected place becomes active again; callers set it only when the owner
    added the place by hand, never for automated research.
    """
    existing = None
    if place_id is not None:
        existing = get_activity_by_id(place_id)
        if existing is None:
            return False, activity, False
    elif activity.get('url'):
        existing = get_activity_by_url(activity['url'])
    elif activity.get('googleMapsLink'):
        existing = get_activity_by_maps_link(activity['googleMapsLink'])
    else:
        return False, activity, False

    if existing is None:
        return True, insert_activity(activity), False

    updated = update_analysed_fields(existing['id'], activity)
    if updated and restore and updated.get('status') == 'rejected':
        updated = restore_activity(existing['id'])
    return updated is not None, updated or activity, True


def format_prices_text(prices: list[dict]) -> str:
    """Format a list of {service, price} dicts into a single text string."""
    if not prices:
        return ''
    parts = []
    for p in prices:
        service = p.get('service', '')
        price = p.get('price', '')
        if service and price:
            parts.append(f"{service}: {price}")
        elif price:
            parts.append(price)
    return '; '.join(parts)
