#!/usr/bin/env python3
"""
Process a single URL through the full pipeline (same as the Telegram bot):
1. Check if URL exists in all-urls.json
2. Add URL to all-urls.json
3. Check if URL is alive
4. Run analyser to extract info
5. Save to the database

Usage:
    python process-one-item.py <URL> [--place-id N] [--preserve-name]
                               [--preserve-category] [--maps-link URL]

The last line of output is `RESULT_JSON:{...}` with `saved` (bool) and either
`placeId` and `updated`, or `reason`. The exit code is 0 when the place was
saved and 2 when it was not; the API (node-server/server.js) relies on both.
"""

import argparse
import sys
import json
import asyncio
import aiohttp
from pathlib import Path
from datetime import date

from dotenv import load_dotenv

load_dotenv()

from analyser import analyse_url
from data_service import normalize_url, save_or_update_activity, build_place_fields

# Paths
SCRIPT_DIR = Path(__file__).parent
DATA_DIR = SCRIPT_DIR.parent / "data"
ALL_URLS_FILE = DATA_DIR / "all-urls.json"

# Request settings for alive check
TIMEOUT = 10
USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36"

# Prefix of the machine-readable last line; mirrored in node-server/server.js.
RESULT_PREFIX = "RESULT_JSON:"


# ============================================================
# all-urls.json management
# ============================================================

def load_all_urls() -> list[dict]:
    try:
        with open(ALL_URLS_FILE, "r", encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return []


def save_all_urls(urls: list[dict]) -> None:
    with open(ALL_URLS_FILE, "w", encoding="utf-8") as f:
        json.dump(urls, f, indent=2, ensure_ascii=False)


def url_exists_in_all_urls(url: str) -> bool:
    all_urls = load_all_urls()
    normalized = normalize_url(url)
    for entry in all_urls:
        if normalize_url(entry.get("url", "")) == normalized:
            return True
    return False


def add_url_to_all_urls(url: str) -> None:
    all_urls = load_all_urls()
    new_entry = {
        "url": url,
        "source": "cli",
        "addedAt": date.today().isoformat(),
    }
    all_urls.append(new_entry)
    save_all_urls(all_urls)


def update_url_in_all_urls(url: str, alive: bool, content_type: str) -> None:
    all_urls = load_all_urls()
    normalized = normalize_url(url)
    for entry in all_urls:
        if normalize_url(entry.get("url", "")) == normalized:
            entry["alive"] = alive
            entry["contentType"] = content_type
            break
    save_all_urls(all_urls)


# ============================================================
# Alive check
# ============================================================

def get_content_type_label(content_type: str | None) -> str:
    if not content_type:
        return "unknown"
    content_type = content_type.lower().split(";")[0].strip()
    mappings = {
        "text/html": "website",
        "application/pdf": "pdf",
        "application/json": "json",
        "text/plain": "text",
        "image/": "image",
        "video/": "video",
        "audio/": "audio",
    }
    for pattern, label in mappings.items():
        if pattern in content_type:
            return label
    return "other"


async def check_url_alive(url: str) -> tuple[bool, str]:
    headers = {"User-Agent": USER_AGENT}
    timeout = aiohttp.ClientTimeout(total=TIMEOUT)
    try:
        async with aiohttp.ClientSession(headers=headers) as session:
            try:
                async with session.head(url, timeout=timeout, allow_redirects=True, ssl=False) as response:
                    is_alive = response.status < 400
                    content_type = get_content_type_label(response.headers.get("Content-Type"))
                    return (is_alive, content_type)
            except aiohttp.ClientError:
                async with session.get(url, timeout=timeout, allow_redirects=True, ssl=False) as response:
                    is_alive = response.status < 400
                    content_type = get_content_type_label(response.headers.get("Content-Type"))
                    return (is_alive, content_type)
    except Exception:
        return (False, "unknown")


# ============================================================
# Pipeline
# ============================================================

async def process_url(
    url: str,
    preserve_name: bool = False,
    preserve_category: bool = False,
    google_maps_link: str | None = None,
    place_id: int | None = None,
) -> dict:
    """Run the pipeline for one URL and return the outcome.

    The result is {"saved": True, "placeId": ..., "updated": ...} or
    {"saved": False, "reason": ...}. `place_id` pins the row to update (the
    Reanalyse flow); without it the row is found by URL or created.
    """
    # Step 1: Check if URL exists in all-urls.json
    if url_exists_in_all_urls(url):
        print(f"ℹ️  URL already in database: {url}")
        print("    Re-analyzing and updating information.")
    else:
        # Step 2: Add to all-urls.json
        add_url_to_all_urls(url)
        print(f"📥 Added to URL database: {url}")

    # Step 3: Check if alive
    print(f"🔍 Checking if website is alive...")

    is_alive, content_type = await check_url_alive(url)
    update_url_in_all_urls(url, is_alive, content_type)

    if not is_alive:
        print(f"❌ Website is not accessible: {url}")
        print("   The URL has been saved but cannot be analyzed right now.")
        return {"saved": False, "reason": "The website is not accessible right now."}

    if content_type != "website":
        print(f"⚠️  URL is not a website (type: {content_type}): {url}")
        print("   Only HTML websites can be analyzed.")
        return {"saved": False, "reason": f"Not a website (type: {content_type}); only HTML pages can be analysed."}

    print(f"✅ Website is alive (type: {content_type})")

    # Step 4: Run analyser
    print(f"🤖 Analyzing website content...")

    try:
        analysis = await analyse_url(url)

        if not analysis.available or analysis.error:
            print(f"❌ Analysis failed: {url}")
            print(f"   Error: {analysis.error or 'Unknown error'}")
            return {"saved": False, "reason": f"Analysis failed: {analysis.error or 'unknown error'}"}

        # Step 5: Save to DB (preserves shortName / category when those flags are set)
        fields = build_place_fields(
            analysis,
            preserve_name=preserve_name,
            preserve_category=preserve_category,
            google_maps_link=google_maps_link,
        )
        # This script is run by the owner (CLI or the app's Add / Reanalyse),
        # so a previously rejected place comes back.
        success, place, is_update = save_or_update_activity(fields, place_id=place_id, restore=True)

        if success:
            action = "Updated" if is_update else "Saved"
            print(f"\n✅ {action} in the database!")
        else:
            print(f"\n❌ Failed to save to the database")
            return {"saved": False, "reason": "The analysis worked but saving to the database failed."}

        # Print result summary
        print(f"\n{'=' * 50}")
        print(f"📛 Name:        {analysis.short_name or 'N/A'}")
        print(f"🔗 URL:         {analysis.url}")
        if analysis.description:
            print(f"📝 Description: {analysis.description}")
        if analysis.category:
            print(f"🏷️  Category:    {analysis.category}")
        if analysis.address:
            print(f"📍 Address:     {analysis.address}")
        if analysis.open_hours:
            print(f"🕐 Hours:       {analysis.open_hours}")
        if analysis.driving_minutes or analysis.transit_minutes:
            print(f"🚗 Travel:      {analysis.driving_minutes or '?'} min driving, {analysis.transit_minutes or '?'} min transit ({analysis.distance_km or '?'} km)")
        if analysis.services:
            print(f"🎯 Services:    {', '.join(analysis.services[:5])}")
        if analysis.prices:
            for p in analysis.prices[:5]:
                print(f"💰 Price:       {p['service']}: {p['price']}")
        print(f"{'=' * 50}")
        return {"saved": True, "placeId": place["id"], "updated": is_update}

    except Exception as e:
        print(f"❌ Failed to analyze: {url}")
        print(f"   Error: {e}")
        return {"saved": False, "reason": f"Analysis crashed: {e}"}


async def main():
    parser = argparse.ArgumentParser(
        description="Process a single URL through the full analyser pipeline."
    )
    parser.add_argument("url", help="URL to analyse (must start with http:// or https://)")
    parser.add_argument(
        "--preserve-name",
        action="store_true",
        help="Don't overwrite the existing shortName with the LLM-derived one.",
    )
    parser.add_argument(
        "--preserve-category",
        action="store_true",
        help="Don't overwrite the existing category with the LLM-derived one.",
    )
    parser.add_argument(
        "--maps-link",
        default=None,
        help="Optional Google Maps URL to attach to the activity record.",
    )
    parser.add_argument(
        "--place-id",
        type=int,
        default=None,
        help="Update this existing place instead of looking the row up by URL.",
    )
    args = parser.parse_args()

    url = args.url
    if not url.startswith("http://") and not url.startswith("https://"):
        print(f"❌ Invalid URL: {url}")
        print("   URL must start with http:// or https://")
        print(RESULT_PREFIX + json.dumps({"saved": False, "reason": "URL must start with http:// or https://"}))
        sys.exit(1)

    print(f"🚀 Processing: {url}\n")
    result = await process_url(
        url,
        preserve_name=args.preserve_name,
        preserve_category=args.preserve_category,
        google_maps_link=args.maps_link,
        place_id=args.place_id,
    )
    print("\n✅ Done!" if result["saved"] else "\n⚠️  Nothing was saved.")
    print(RESULT_PREFIX + json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["saved"] else 2)


if __name__ == "__main__":
    asyncio.run(main())
