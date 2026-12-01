#!/usr/bin/env python3
"""Add the organiser's link, and a missing address, to the events that passed the filter.

Usage:
    python3 add_details.py curated.json

Reads the filter step's file and, for every item of group "event" without an
"organiserUrl", opens its page on the source ("url", then each "alsoOn") and
takes the link the source gives to the organiser's own website. The file is
rewritten in place.

This runs after filtering on purpose: it costs one request per event, and a
weekend has about 150 collected rows but only some 30 kept events.

Also filled, when the page has it and the item's "locationText" has no street
or postcode yet: the venue's address.

Only the Python standard library is used.
"""

import argparse
import json
import os
import re
import sys
import urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import collect_events  # noqa: E402  (the readers and the page parser live there)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("curated", help="the filter step's JSON file; rewritten in place")
    parser.add_argument("--timeout", type=int, default=collect_events.TIMEOUT, help="seconds to wait for one page")
    args = parser.parse_args()
    collect_events.TIMEOUT = args.timeout

    with open(args.curated, encoding="utf-8") as handle:
        curated = json.load(handle)
    events = [item for item in curated.get("items", []) if item.get("group") == "event"]
    todo = [item for item in events if not item.get("organiserUrl")]
    collect_events.say(f"{len(events)} events, {len(todo)} without an organiser's link")

    found = addresses = 0
    unreadable = []
    for number, item in enumerate(todo, 1):
        for page_url in [item.get("url")] + list(item.get("alsoOn") or []):
            if not page_url:
                continue
            try:
                details = collect_events.page_details(collect_events.fetch(page_url), page_url)
            except (urllib.error.URLError, TimeoutError, OSError) as error:
                unreadable.append(f"{page_url}: {error}")
                continue
            address = details.get("address")
            # Only when the place so far is a bare venue name.
            if address and not re.search(r"\d", str(item.get("locationText") or "")):
                item["locationText"] = address
                addresses += 1
            if details.get("organiser_url"):
                item["organiserUrl"] = details["organiser_url"]
                found += 1
                break
        if number % 10 == 0:
            collect_events.say(f"  {number} of {len(todo)} done")

    with open(args.curated, "w", encoding="utf-8") as handle:
        json.dump(curated, handle, ensure_ascii=False, indent=1)

    missing = [item["title"] for item in events if not item.get("organiserUrl")]
    collect_events.say(f"organiser's link found for {found} more events, address filled for {addresses}")
    if missing:
        collect_events.say(f"{len(missing)} events have no organiser's link on any source page; they will open their source page:")
        for title in missing:
            collect_events.say(f"  - {title}")
    for line in unreadable:
        collect_events.say(f"could not read {line}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
