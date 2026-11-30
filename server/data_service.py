"""
Data service for managing places.

Thin layer over db_service (PostgreSQL) plus the one place where an analyser
result is turned into the fields that get stored.
"""
import re
from typing import TypedDict, Optional
from urllib.parse import urlparse

from db_service import (
    load_all_activities,
    get_activity_by_url,
    is_source_url,
    save_or_update_activity as _db_save_or_update,
    format_prices_text,
)


class PriceInfo(TypedDict):
    service: str
    price: str


class Activity(TypedDict, total=False):
    id: int
    url: Optional[str]
    shortName: str
    alive: bool
    status: str
    createdAt: str
    lastUpdated: str
    category: Optional[str]
    openHours: Optional[str]
    address: Optional[str]
    googleMapsLink: Optional[str]
    services: Optional[list[str]]
    description: Optional[str]
    userRating: Optional[int]
    drivingMinutes: Optional[int]
    transitMinutes: Optional[int]
    distanceKm: Optional[float]
    userComment: Optional[str]
    price: Optional[str]
    ageMin: Optional[int]
    ageNote: Optional[str]


def normalize_url(url: str) -> str:
    """Normalize a URL for comparing entries of data/all-urls.json.

    Database lookups don't use this: they go through the url_key() SQL
    function so Node and Python agree on what "the same URL" means.
    """
    try:
        parsed = urlparse(url)
        path = parsed.path.rstrip("/")
        return f"{parsed.scheme}://{parsed.hostname.lower()}{path}{parsed.query}"
    except Exception:
        return url.lower().rstrip("/")


def hostname_label(url: str) -> str:
    """Short fallback name for a URL: its host without "www."."""
    try:
        return url.split("/")[2].replace("www.", "")
    except IndexError:
        return url


def parse_age_min(age_range: Optional[str]) -> Optional[int]:
    """Pull a minimum age out of text like "4-12 years" or "from 6 years".

    Returns None when the text doesn't clearly state one (e.g. "all ages"),
    because a missing minimum is recorded as unknown, never guessed.
    """
    if not age_range:
        return None
    text = age_range.strip().lower()
    for pattern in (r'^(\d{1,2})\s*[-–]\s*\d{1,2}\b', r'^(?:from|ab)\s+(\d{1,2})\b', r'^(\d{1,2})\s*\+'):
        match = re.match(pattern, text)
        if match:
            return int(match.group(1))
    return None


def build_place_fields(
    result,
    preserve_name: bool = False,
    preserve_category: bool = False,
    google_maps_link: Optional[str] = None,
    fallback_name: Optional[str] = None,
) -> dict:
    """Turn an analyser result (analyser.CrawlResult) into the fields to store.

    A key that is left out keeps whatever the row already has, so
    `preserve_name` / `preserve_category` protect a name or category the owner
    edited by hand (the Reanalyse flow), and facts the analyser didn't find
    this time are not wiped.
    """
    fields: dict = {"url": result.url, "alive": result.available}
    if not preserve_name:
        fields["shortName"] = result.short_name or fallback_name or hostname_label(result.url)
    if not preserve_category and result.category:
        fields["category"] = result.category
    if result.open_hours:
        fields["openHours"] = result.open_hours
    if result.address:
        fields["address"] = result.address
    if google_maps_link:
        fields["googleMapsLink"] = google_maps_link
    if result.prices:
        fields["price"] = format_prices_text(result.prices)
    if result.services:
        fields["services"] = result.services
    if result.description:
        fields["description"] = result.description
    if result.age_range:
        fields["ageNote"] = result.age_range
        age_min = parse_age_min(result.age_range)
        if age_min is not None:
            fields["ageMin"] = age_min
    if result.driving_minutes is not None:
        fields["drivingMinutes"] = result.driving_minutes
    if result.transit_minutes is not None:
        fields["transitMinutes"] = result.transit_minutes
    if result.distance_km is not None:
        fields["distanceKm"] = result.distance_km
    return fields


def load_activities(include_rejected: bool = False) -> list[Activity]:
    try:
        return load_all_activities(include_rejected=include_rejected)
    except Exception as e:
        print(f"Error loading activities: {e}")
        return []


def is_duplicate(url: str) -> bool:
    """Check if the URL is already known: as a place (rejected ones count) or as a source."""
    return get_activity_by_url(url) is not None or is_source_url(url)


def save_or_update_activity(
    activity: Activity,
    place_id: Optional[int] = None,
    restore: bool = False,
) -> tuple[bool, Activity, bool]:
    """Save or update a place. Returns (success, place, is_update).

    See db_service.save_or_update_activity for `place_id` and `restore`.
    """
    try:
        return _db_save_or_update(activity, place_id=place_id, restore=restore)
    except Exception as e:
        print(f"Error saving activity: {e}")
        return False, activity, False
