#!/usr/bin/env python3
"""
Script to run the analyser for all URLs in all-urls.json that:
1. Are not yet in the database
2. Have contentType == "website"
3. Are alive
"""

import json
import asyncio
from pathlib import Path
from urllib.parse import urlparse

from dotenv import load_dotenv

load_dotenv()

from analyser import analyse_url
from data_service import save_or_update_activity, build_place_fields, is_duplicate

# Paths
SCRIPT_DIR = Path(__file__).parent
DATA_DIR = SCRIPT_DIR.parent / "data"
ALL_URLS_FILE = DATA_DIR / "all-urls.json"
DATA_FILE = DATA_DIR / "data.json"


def load_all_urls() -> list[dict]:
    """Load URLs from all-urls.json"""
    with open(ALL_URLS_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def get_urls_to_analyse() -> list[dict]:
    """
    Find URLs that need to be analysed:
    - Present in all-urls.json
    - Not known to the database yet. A place the owner rejected is known and
      is never analysed again by this automated run.
    - contentType == "website"
    - alive == True
    """
    urls_to_analyse = []
    for entry in load_all_urls():
        url = entry.get("url", "")
        content_type = entry.get("contentType", "unknown")
        alive = entry.get("alive", False)

        # Skip if not a website
        if content_type != "website":
            continue

        # Skip if not alive
        if not alive:
            continue

        # Skip if already in the database (active or rejected)
        if is_duplicate(url):
            continue

        urls_to_analyse.append(entry)

    return urls_to_analyse


def save_analysis_result(result, url_entry: dict) -> None:
    """Save the analysis result to the database."""
    fields = build_place_fields(result, fallback_name=url_entry.get("title") or None)
    # Automated research: never restores a rejected place.
    save_or_update_activity(fields)


def mark_as_visited(url: str) -> None:
    """Mark a URL as visited in all-urls.json"""
    all_urls = load_all_urls()
    
    for entry in all_urls:
        if entry.get("url") == url:
            entry["visited"] = True
            break
    
    with open(ALL_URLS_FILE, "w", encoding="utf-8") as f:
        json.dump(all_urls, f, indent=2, ensure_ascii=False)


async def run_analysis_batch(urls_to_analyse: list[dict], batch_size: int = 5) -> None:
    """Run analysis for all URLs, with a pause between batches."""
    total = len(urls_to_analyse)
    success_count = 0
    error_count = 0
    
    for i, url_entry in enumerate(urls_to_analyse, 1):
        url = url_entry["url"]
        title = url_entry.get("title", "")[:50]
        
        print(f"\n[{i}/{total}] Analysing: {url}")
        if title:
            print(f"         Title: {title}...")
        
        try:
            result = await analyse_url(url)
            
            if result.available and not result.error:
                save_analysis_result(result, url_entry)
                mark_as_visited(url)
                success_count += 1
                print(f"  ✅ Saved: {result.category or 'unknown'} - {result.description[:60] if result.description else 'No description'}...")
            else:
                mark_as_visited(url)
                error_msg = result.error or "Not available"
                print(f"  ⚠️  Skipped: {error_msg}")
                
        except Exception as e:
            error_count += 1
            print(f"  ❌ Error: {e}")
        
        # Delay between requests to be nice to servers and avoid Sheets API rate limits
        if i < total:
            await asyncio.sleep(5)
    
    print("\n" + "=" * 60)
    print("SUMMARY")
    print("=" * 60)
    print(f"Total processed: {total}")
    print(f"✅ Successfully saved: {success_count}")
    print(f"❌ Errors: {error_count}")
    print(f"⚠️  Skipped: {total - success_count - error_count}")


async def main():
    print("🔍 Finding URLs to analyse...")
    
    urls_to_analyse = get_urls_to_analyse()
    
    if not urls_to_analyse:
        print("✅ No new URLs to analyse. All websites from all-urls.json are already in data.json.")
        return
    
    print(f"\n📋 Found {len(urls_to_analyse)} URLs to analyse:")
    for entry in urls_to_analyse[:10]:
        print(f"   - {entry['url'][:60]}...")
    if len(urls_to_analyse) > 10:
        print(f"   ... and {len(urls_to_analyse) - 10} more")
    
    print("\n🚀 Starting analysis...")
    await run_analysis_batch(urls_to_analyse)
    
    print("\n✅ Done!")


if __name__ == "__main__":
    asyncio.run(main())

