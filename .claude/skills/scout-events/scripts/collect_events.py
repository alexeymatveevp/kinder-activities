#!/usr/bin/env python3
"""Collect event listings from source websites into compact rows.

Usage:
    python3 collect_events.py --from 2026-12-01 --to 2026-12-21 --out rows.jsonl URL [URL ...]

Each URL is a source (a calendar or aggregator). The host decides how it is
read: muenchen.de, kindaling.de, muenchenmitkind.de and olympiapark.de have
their own reader below; any other host is read once and searched for
schema.org Event data (JSON-LD). Nothing is rendered in a browser.

One JSON object per line is written to --out, one per event (a listing that
repeats an event for every day or time slot is folded into one row with a
`days` list). A summary per source goes to stdout as each source finishes.
A source that yields no rows is reported as a warning: the site has probably
changed, or needs a browser. The exit code is 1 when any source FAILED, even
if others gave rows.

Row fields (empty ones are left out):
    source, title, url, start, end, days, time, location, age, category,
    price, description, schedule, status, online, organiser_url

`days` are the dates inside the window, `start`/`end` the whole run as the
source gives it. `schedule` is a stated rhythm ("weekly Fri 07:00-15:00"),
`status` is "cancelled", "sold out" or "some dates sold out", `online` is
true for an online-only event, `organiser_url` is the link the source gives
to the organiser's own page. These four exist only where the list or the page
the reader already opens carries them (today: Kindaling). For the other
sources, add_details.py fetches the organiser's link for the events that
passed the filter.

Everything in a row is what the SOURCE says. It is a lead, not a confirmed
fact. Only the Python standard library is used.
"""

import argparse
import html
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime

USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"
)
PAUSE_SECONDS = 0.4  # between requests, to stay polite
# München mit Kind sometimes needs more than 30 seconds for one page.
TIMEOUT = 120


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

_last_request = 0.0


def fetch(url: str) -> str:
    """GET a page as text. A timeout or a server error is tried once more;
    after that the error is raised."""
    global _last_request
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "de"})
    for attempt in (1, 2):
        wait = PAUSE_SECONDS - (time.time() - _last_request)
        if wait > 0:
            time.sleep(wait)
        try:
            with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
                raw = response.read()
                charset = response.headers.get_content_charset() or "utf-8"
            return raw.decode(charset, errors="replace")
        except urllib.error.HTTPError as error:
            if attempt == 2 or error.code < 500:
                raise
        except (urllib.error.URLError, TimeoutError):
            if attempt == 2:
                raise
        finally:
            _last_request = time.time()
    raise AssertionError("unreachable")


def say(line: str) -> None:
    """Progress on stdout, shown at once even when stdout is not a terminal."""
    print(line, flush=True)


def text(fragment: str) -> str:
    """Visible text of an HTML fragment, on one line."""
    fragment = re.sub(r"<(script|style)\b.*?</\1>", " ", fragment or "", flags=re.S | re.I)
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", fragment))).strip()


def first(pattern: str, haystack: str, flags=re.S):
    match = re.search(pattern, haystack, flags)
    return match.group(1) if match else None


def iso_day(value) -> str | None:
    """'2026-12-01T12:00:00Z', '2026-12-01 20:00' or '01.12.2026' -> '2026-12-01'."""
    if not value:
        return None
    value = str(value).strip()
    match = re.match(r"(\d{4})-(\d{2})-(\d{2})", value)
    if match:
        return "-".join(match.groups())
    match = re.match(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", value)
    if match:
        day, month, year = match.groups()
        return f"{year}-{int(month):02d}-{int(day):02d}"
    return None


def clock(value) -> str | None:
    """The HH:MM in a date-time string, unless it is midnight or missing."""
    match = re.search(r"(\d{1,2}):(\d{2})", str(value or ""))
    if not match or (match.group(1) in ("0", "00") and match.group(2) == "00"):
        return None
    return f"{int(match.group(1)):02d}:{match.group(2)}"


def json_ld_blocks(page: str) -> list:
    blocks = []
    for raw in re.findall(r"<script[^>]*application/ld\+json[^>]*>(.*?)</script>", page, re.S | re.I):
        try:
            blocks.append(json.loads(raw))
        except json.JSONDecodeError:
            continue
    return blocks


def find_typed(node, wanted: str, found: list) -> list:
    """Every object in a JSON-LD tree whose @type is `wanted` (or ends with it)."""
    if isinstance(node, dict):
        kinds = node.get("@type")
        kinds = kinds if isinstance(kinds, list) else [kinds]
        if any(isinstance(k, str) and k.endswith(wanted) for k in kinds):
            found.append(node)
        for value in node.values():
            find_typed(value, wanted, found)
    elif isinstance(node, list):
        for value in node:
            find_typed(value, wanted, found)
    return found


def row_from_schema_event(event: dict, source: str, fallback_url: str) -> dict:
    """A row from a schema.org Event object."""
    location = event.get("location") or {}
    if isinstance(location, list):
        location = location[0] if location else {}
    place = ""
    if isinstance(location, dict):
        address = location.get("address") or {}
        if isinstance(address, dict):
            address = ", ".join(
                str(address[k]) for k in ("streetAddress", "postalCode", "addressLocality") if address.get(k)
            )
        place = ", ".join(str(p) for p in (location.get("name"), address) if p)
    elif isinstance(location, str):
        place = location

    offers = event.get("offers") or []
    offers = offers if isinstance(offers, list) else [offers]
    prices = []
    for offer in offers:
        if isinstance(offer, dict) and offer.get("price") not in (None, ""):
            label = f"{offer.get('name')}: " if offer.get("name") else ""
            prices.append(f"{label}{offer['price']} {offer.get('priceCurrency', '')}".strip())

    url = event.get("url") or event.get("@id")
    start_time, end_time = clock(event.get("startDate")), clock(event.get("endDate"))
    return {
        "source": source,
        "title": html.unescape(str(event.get("name") or "")).strip(),
        "url": url if isinstance(url, str) and url.startswith("http") else fallback_url,
        "start": iso_day(event.get("startDate")),
        "end": iso_day(event.get("endDate")),
        "time": " - ".join(t for t in (start_time, end_time) if t),
        "location": place,
        "age": str(event.get("typicalAgeRange") or ""),
        "price": "; ".join(prices),
        "description": text(str(event.get("description") or ""))[:300],
    }


# Links on an event page that never lead to the organiser.
NOT_AN_ORGANISER = re.compile(
    r"facebook\.|instagram\.|twitter\.|//x\.com|youtube\.|youtu\.be|pinterest\.|linkedin\.|whatsapp\.|wa\.me|"
    r"google\.|goo\.gl|apple\.com|etracker\.|usercentrics|cookie|devowl\.|gmpg\.org|w3\.org|schema\.org|"
    r"berlin\.de|hamburg\.de|koeln\.de|stadtbranchenbuch|berlinmitkind|himbeer|mvv-muenchen|mvg\.de|"
    r"\.(?:ics|png|jpe?g|webp|svg|css|js|pdf)(?:[?#]|$)",
    re.I,
)


def outside_links(fragment: str, own_host: str) -> list:
    """http(s) links in an HTML fragment that lead to another website."""
    links = []
    for link in re.findall(r"""href=["'](https?://[^"'\s>]+)["']""", fragment or ""):
        link = html.unescape(link)
        host = urllib.parse.urlsplit(link).netloc.lower().removeprefix("www.")
        # "kindermuseum-muenchen.de" is not part of "muenchen.de".
        if host == own_host or host.endswith("." + own_host) or NOT_AN_ORGANISER.search(link) or link in links:
            continue
        links.append(link)
    return links


def page_details(page: str, url: str) -> dict:
    """What an event's page on a source says beyond the list: the link to the
    organiser's own website (`organiser_url`) and, where given, the venue's
    address. Empty when the page has neither or the host is not known."""
    host = urllib.parse.urlsplit(url).netloc.lower().removeprefix("www.")
    details = {}
    if host == "kindaling.de":
        # The booking button, when tickets are sold by the organiser.
        link = first(r'<a href="([^"]+)"[^>]*id="listing-cta-btn-external"', page)
        if link:
            details["organiser_url"] = html.unescape(link)
    elif host == "muenchenmitkind.de":
        # The text often ends with "Weitere Infos gibt's hier"; below it is a
        # block with the venue's address and website.
        start = page.find("type-event")
        block = page.find('"local-info"', start)
        text_part = page[start:block if block > 0 else len(page)] if start > 0 else ""
        venue_site = first(r'class\s*=\s*"url">\s*<a href="([^"]+)"', page)
        links = outside_links(text_part, "muenchenmitkind.de")
        if links or venue_site:
            details["organiser_url"] = links[0] if links else html.unescape(venue_site)
        address = first(r"<address>(.*?)</address>", page)
        if address:
            details["address"] = ", ".join(t for t in (text(part) for part in re.split(r"<br\s*/?>", address)) if t)
    elif host == "muenchen.de" and "/veranstaltungen/event/" not in url:
        # Not for a listing page: an entry without a page of its own links to
        # the listing, whose first outside link belongs to some other event.
        body = first(r"<main\b(.*?)</main>", page) or page
        links = outside_links(body, "muenchen.de")
        if links:
            details["organiser_url"] = links[0]
    return details


class Folder:
    """Folds repeated listings of one event (one per day or time slot) into one row."""

    def __init__(self):
        self.rows: dict = {}

    def add(self, key, row: dict, day: str | None = None) -> None:
        kept = self.rows.setdefault(key, row)
        if day:
            days = kept.setdefault("days", [])
            if day not in days:
                days.append(day)
        # An event can have several time slots; keep each different one.
        times = kept.setdefault("_times", [])
        if row.get("time") and row["time"] not in times:
            times.append(row["time"])

    def result(self) -> list:
        rows = []
        for row in self.rows.values():
            times = sorted(row.pop("_times", []))
            if len(times) > 1:
                row["time"] = " / ".join(times[:6]) + (" ..." if len(times) > 6 else "")
            days = sorted(row.get("days") or [])
            if days:
                row["days"] = days
                row["start"] = row.get("start") or days[0]
                if not row.get("end") and days[-1] != row["start"]:
                    row["end"] = days[-1]
            rows.append(row)
        return rows


# ---------------------------------------------------------------------------
# Readers, one per known host. Each returns (rows, notes).
# ---------------------------------------------------------------------------

def read_muenchen_de(source_url: str, day_from: date, day_to: date, max_pages: int):
    """muenchen.de event search. The list repeats an event once per time slot,
    so 400 "Veranstaltungen" are often fewer than 30 different events."""
    parts = urllib.parse.urlsplit(source_url)
    base = f"{parts.scheme}://{parts.netloc}{parts.path}"
    params = [
        ("search", "1"),
        ("type", "intro"),
        ("field_subevent_start_date_value_1[date]", day_from.isoformat()),
        ("field_subevent_end_date_value[date]", day_to.isoformat()),
    ]
    # The category lives in the query, not in the path: without it the search
    # returns every event in the city.
    if "familie-kinder" in parts.path:
        params += [
            ("field_category_one_target_id[0]", "27895"),
            ("field_category_two_target_id", "Familie / Kinder (27895)"),
        ]
    notes, folder = [], Folder()
    for page_no in range(max_pages):
        page = fetch(base + "?" + urllib.parse.urlencode(params + [("page", str(page_no))]))
        items = re.split(r'<li class="m-listing__list-item">', page)[1:]
        if page_no == 0:
            notes.append("site says: " + (text(first(r'm-listing__headline">(.*?)</h2>', page) or "") or "no count"))
        if not items:
            break
        for item in items:
            title = text(first(r'itemprop="name">(.*?)</h3>', item) or "")
            if not title:
                continue
            link = first(r'itemprop="url" href="([^"]+)"', item)
            slots = re.findall(r'<time datetime="([^"]+)"', item)
            row = {
                "source": "muenchen.de",
                "title": title,
                "url": urllib.parse.urljoin(base, link) if link else base,
                "start": iso_day(first(r'itemprop="startDate"[^>]*datetime="([^"]+)"', item)),
                "end": iso_day(first(r'itemprop="endDate"[^>]*datetime="([^"]+)"', item)),
                "time": " - ".join(t for t in (clock(s) for s in slots[:2]) if t),
                "location": text(first(r'itemprop="location">(.*?)</p>', item) or ""),
                "category": text(first(r'm-event-list-item__category">(.*?)</p>', item) or ""),
            }
            folder.add(link or title.lower(), row, iso_day(slots[0]) if slots else None)
        if len(items) < 30:
            break
    else:
        notes.append(f"stopped after {max_pages} pages; there may be more")
    return folder.result(), notes


def read_muenchenmitkind(source_url: str, day_from: date, day_to: date, max_pages: int):
    """HIMBEER calendar on muenchenmitkind.de. The calendar page fills its list
    by script, but the same list is served as plain HTML when the query names
    a date range. 18 entries per page, one entry per event per day."""
    base = "https://muenchenmitkind.de/veranstaltungskalender/"
    notes, folder = [], Folder()
    for page_no in range(1, max_pages + 1):
        query = urllib.parse.urlencode({
            "id": "1", "ajax": "1", "order": "ASC", "view": "list", "limit": "18",
            "orderby": "event_start_date,event_start_time,event_name",
            "von": day_from.isoformat(), "bis": day_to.isoformat(), "seite": str(page_no),
        })
        page = fetch(f"{base}?{query}")
        articles = re.findall(r"<article class='em-event[^']*'>(.*?)</article>", page, re.S)
        if not articles:
            break
        for article in articles:
            title = text(first(r"class='entry-title'>(.*?)</h3>", article) or "")
            link = first(r"class='entry-title'>\s*<a href='([^']+)'", article)
            day = iso_day(text(first(r"<span class='date'>(.*?)</span>", article) or ""))
            if not title:
                continue
            location = text(first(r"<div class='location[^']*'>(.*?)</div>", article) or "")
            row = {
                "source": "muenchenmitkind.de",
                "title": title,
                "url": link or base,
                "time": text(first(r"<span class='time'>(.*?)</span>", article) or ""),
                "location": location,
                "age": text(first(r"<span class='age'>(.*?)</span>", article) or ""),
                "category": text(first(r"<span class='cat'>(.*?)</span>", article) or ""),
                "description": text(first(r"<div class='content'>(.*?)</div>", article) or "")[:300],
            }
            folder.add((title.lower(), location.lower()), row, day)
        last_page = max((int(n) for n in re.findall(r"seite=(\d+)", page)), default=page_no)
        if page_no >= last_page:
            break
    else:
        notes.append(f"stopped after {max_pages} pages; there may be more (narrow the dates)")
    return folder.result(), notes


def read_kindaling(source_url: str, day_from: date, day_to: date, max_pages: int):
    """Kindaling. The list gives title, age, tags and price but no dates, so
    every event's own page is fetched for its schema.org Event data."""
    base = "https://www.kindaling.de/veranstaltungen/muenchen"
    notes, cards = [], {}
    for page_no in range(1, max_pages + 1):
        query = urllib.parse.urlencode([
            ("q[for_date_range][]", day_from.isoformat()),
            ("q[for_date_range][]", day_to.isoformat()),
            ("page", str(page_no)),
        ])
        page = fetch(f"{base}?{query}")
        found = re.findall(r'<a id="search-result-cta-\d+" href="([^"]+)"(.*?)</a>', page, re.S)
        new = 0
        for link, card in found:
            if link in cards:
                continue
            new += 1
            cards[link] = {
                "title": text(first(r'activiti__title">\s*<span>(.*?)</span>', card) or ""),
                "age": text(first(r'activiti__age">(.*?)</div>', card) or ""),
                "category": ", ".join(text(t) for t in re.findall(r'class="category-tag">(.*?)</span>', card, re.S)),
                "place_price": text(first(r'activiti__place">(.*?)</div>', card) or ""),
            }
        if not new or f"page={page_no + 1}" not in page:
            break
    else:
        notes.append(f"stopped after {max_pages} list pages; there may be more (narrow the dates)")

    rows = []
    for link, card in cards.items():
        url = urllib.parse.urljoin(base, link)
        row = {"source": "kindaling.de", "title": card["title"], "url": url}
        try:
            page = fetch(url)
            events = []
            for block in json_ld_blocks(page):
                find_typed(block, "Event", events)
            if events:
                row = kindaling_row(events, url, day_from, day_to)
            # The card and the structured data both carry a generic title
            # ("Kindertheater in München für die ganze Familie"); the page
            # heading has the real one.
            heading = text(first(r'<h1[^>]*activity__description__title[^>]*>(.*?)</h1>', page) or "")
            row["title"] = heading or card["title"] or row.get("title", "")
            row.update(page_details(page, url))
        except (urllib.error.URLError, TimeoutError) as error:
            notes.append(f"could not read {url}: {error}")
        row["age"] = row.get("age") or card["age"]
        row["category"] = card["category"]
        if not row.get("price") and "|" in card["place_price"]:
            row["price"] = card["place_price"].split("|", 1)[1].strip()
        if not row.get("location"):
            row["location"] = card["place_price"].split("|", 1)[0].strip()
        rows.append(row)
    return rows, notes


WEEKDAYS = {"Monday": "Mon", "Tuesday": "Tue", "Wednesday": "Wed", "Thursday": "Thu",
            "Friday": "Fri", "Saturday": "Sat", "Sunday": "Sun"}
FREQUENCIES = {"P1D": "daily", "P1W": "weekly", "P2W": "every two weeks", "P1M": "monthly"}


def schedule_text(event: dict) -> str:
    """'weekly Fri 07:00-15:00; weekly Sat 06:00-16:00' from schema.org Schedule data."""
    schedules = event.get("eventSchedule") or []
    schedules = schedules if isinstance(schedules, list) else [schedules]
    parts = []
    for schedule in schedules:
        if not isinstance(schedule, dict):
            continue
        days = schedule.get("byDay") or []
        days = days if isinstance(days, list) else [days]
        names = "/".join(WEEKDAYS.get(str(d).rsplit("/", 1)[-1], str(d)) for d in days)
        hours = "-".join(t for t in (clock(schedule.get("startTime")), clock(schedule.get("endTime"))) if t)
        frequency = FREQUENCIES.get(schedule.get("repeatFrequency"), schedule.get("repeatFrequency") or "")
        part = " ".join(p for p in (frequency, names, hours) if p)
        if part and part not in parts:
            parts.append(part)
    return "; ".join(parts)


def sold_out(event: dict) -> bool:
    offers = event.get("offers") or []
    offers = offers if isinstance(offers, list) else [offers]
    states = [str(o.get("availability", "")) for o in offers if isinstance(o, dict)]
    return bool(states) and all(state.endswith("SoldOut") for state in states)


def kindaling_row(events: list, url: str, day_from: date, day_to: date) -> dict:
    """One row from all the Event objects on a Kindaling page. A page with
    several dates carries one object per date; a weekly offer carries one
    object that spans the whole series and has a schedule."""
    low, high = day_from.isoformat(), day_to.isoformat()
    dated = [e for e in events if iso_day(e.get("startDate")) and iso_day(e.get("startDate")) == (iso_day(e.get("endDate")) or iso_day(e.get("startDate")))]
    inside = [e for e in dated if low <= iso_day(e["startDate"]) <= high]
    row = row_from_schema_event((inside or events)[0], "kindaling.de", url)
    row["url"] = url
    starts = sorted(d for d in (iso_day(e.get("startDate")) for e in events) if d)
    ends = sorted(d for d in (iso_day(e.get("endDate")) or iso_day(e.get("startDate")) for e in events) if d)
    if starts:
        row["start"], row["end"] = starts[0], ends[-1]
    if inside:
        row["days"] = sorted({iso_day(e["startDate"]) for e in inside})
        times = []
        for event in inside:
            slot = " - ".join(t for t in (clock(event.get("startDate")), clock(event.get("endDate"))) if t)
            if slot and slot not in times:
                times.append(slot)
        row["time"] = " / ".join(sorted(times)[:6])
    elif dated:
        # Every dated occurrence is outside the window: mark the row so
        # in_window() drops it instead of trusting the overall span.
        row["days"] = sorted({iso_day(e["startDate"]) for e in dated})
    schedules = [t for t in (schedule_text(e) for e in events) if t]
    row["schedule"] = "; ".join(dict.fromkeys(schedules))
    relevant = inside or events
    if any(str(e.get("eventStatus", "")).endswith("EventCancelled") for e in relevant):
        row["status"] = "cancelled"
    elif all(sold_out(e) for e in relevant):
        row["status"] = "sold out"
    elif any(sold_out(e) for e in relevant):
        row["status"] = "some dates sold out"
    if all(str(e.get("eventAttendanceMode", "")).endswith("OnlineEventAttendanceMode") for e in relevant):
        row["online"] = True
    return row


def read_olympiapark(source_url: str, day_from: date, day_to: date, max_pages: int):
    """Olympiapark. Every list page carries schema.org Events, in date order.
    The events have no link of their own in that data."""
    base = "https://www.olympiapark.de/de/veranstaltungen"
    notes, rows, seen = [], [], set()
    for page_no in range(1, max_pages + 1):
        events = []
        for block in json_ld_blocks(fetch(f"{base}?page={page_no}")):
            find_typed(block, "Event", events)
        fresh = [e for e in events if (e.get("name"), e.get("startDate")) not in seen]
        if not fresh:
            break
        for event in fresh:
            seen.add((event.get("name"), event.get("startDate")))
            rows.append(row_from_schema_event(event, "olympiapark.de", base))
        starts = [iso_day(e.get("startDate")) for e in fresh if e.get("startDate")]
        if starts and min(starts) > day_to.isoformat():
            break
    else:
        notes.append(f"stopped after {max_pages} pages; there may be more")
    return rows, notes


def read_generic(source_url: str, day_from: date, day_to: date, max_pages: int):
    """Any other site: one page, searched for schema.org Event data."""
    events = []
    for block in json_ld_blocks(fetch(source_url)):
        find_typed(block, "Event", events)
    host = urllib.parse.urlsplit(source_url).netloc.removeprefix("www.")
    rows = [row_from_schema_event(e, host, source_url) for e in events]
    notes = ["no reader for this site: read one page and looked for schema.org Event data"]
    return rows, notes


READERS = {
    "muenchen.de": read_muenchen_de,
    "muenchenmitkind.de": read_muenchenmitkind,
    "kindaling.de": read_kindaling,
    "olympiapark.de": read_olympiapark,
}


# ---------------------------------------------------------------------------

def in_window(row: dict, day_from: date, day_to: date) -> bool:
    """True when the event has at least one day inside the window. A row with
    no date at all is kept: the reader could not tell, and a person should."""
    start = row.get("start")
    if not start:
        return True
    end = row.get("end") or start
    if end < day_from.isoformat() or start > day_to.isoformat():
        return False
    days = row.get("days")
    if days:
        return any(day_from.isoformat() <= d <= day_to.isoformat() for d in days)
    return True


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("urls", nargs="+", help="source URLs")
    parser.add_argument("--from", dest="day_from", default=date.today().isoformat(), help="first day, YYYY-MM-DD (default today)")
    parser.add_argument("--to", dest="day_to", required=True, help="last day, YYYY-MM-DD")
    parser.add_argument("--out", required=True, help="file to write, one JSON row per line")
    parser.add_argument("--max-pages", type=int, default=40, help="list pages to read per source (default 40)")
    parser.add_argument("--timeout", type=int, default=TIMEOUT, help=f"seconds to wait for one page (default {TIMEOUT})")
    parser.add_argument("--append", action="store_true", help="add to --out instead of replacing it (to re-read one source)")
    args = parser.parse_args()
    globals()["TIMEOUT"] = args.timeout

    day_from = datetime.strptime(args.day_from, "%Y-%m-%d").date()
    day_to = datetime.strptime(args.day_to, "%Y-%m-%d").date()
    if day_to < day_from:
        parser.error("--to is before --from")

    all_rows, failed = [], 0
    for url in args.urls:
        host = urllib.parse.urlsplit(url).netloc.lower().removeprefix("www.")
        reader = next((r for known, r in READERS.items() if host == known or host.endswith("." + known)), read_generic)
        say(f"reading  {host} ...")
        try:
            rows, notes = reader(url, day_from, day_to, args.max_pages)
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            say(f"FAILED   {host}: {error}")
            failed += 1
            continue
        kept = [{k: v for k, v in row.items() if v not in (None, "", [])} for row in rows if in_window(row, day_from, day_to)]
        all_rows += kept
        status = "ok      " if kept else "WARNING "
        say(f"{status} {host}: {len(kept)} events in the window ({len(rows)} read)")
        for note in notes:
            say(f"           {note}")
        if not kept:
            say("           nothing found: the site may have changed, list nothing in this window, or need a browser")

    with open(args.out, "a" if args.append else "w", encoding="utf-8") as out:
        for row in all_rows:
            out.write(json.dumps(row, ensure_ascii=False) + "\n")
    say(f"\n{len(all_rows)} rows {'added to' if args.append else 'written to'} {args.out}")
    if failed:
        say(f"{failed} SOURCE(S) FAILED: the rows above are incomplete. Read each failed source again on its own with --append.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
