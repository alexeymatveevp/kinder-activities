#!/usr/bin/env python3
"""Store the scout's filtered events in the app and write the run report.

Usage:
    python3 publish_events.py curated.json --api <api base> --report docs/scout/<from>-to-<to>.local.md
    python3 publish_events.py curated.json --api <api base> --report ... --dry-run

`curated.json` is what the filter step produced: every collected row, sorted
into a group. This script checks it, adds the items of group "event" to the
app through its API, adds newly found days to events that are already there,
and writes a Markdown report of the whole run. With --dry-run nothing is
written to the app; the report says what would have happened.

A new event is stored without "checkedAt": the facts come from a source's
listing and were not confirmed on the organiser's page. The app shows it as
"New" until the owner opens it. Its title opens "organiserUrl" (the source
page when there is none), and every source page is kept in "sourceUrls".

curated.json:
    {
      "window": {"from": "2026-12-04", "to": "2026-12-06"},
      "collected": 151,                      rows the collector wrote
      "sourcesRead": ["Kindaling", ...],
      "sourcesLeftOut": ["muenchen.de city-wide listing: mostly for adults"],
      "sourceProblems": ["..."],
      "items": [ ... ]
    }

Every item has "group", "title", and "rows" (how many collected rows it
stands for; 1 unless rows were merged). By group:

    event     startDate, endDate or dates; url (its page on the best source);
              label; and any of alsoOn (its pages on other sources),
              organiserUrl (the organiser's own page), timeNote, locationText,
              placeId, ageNote, ageMin, price, bookingNote, description, note
    regular   when (the rhythm), url, label, locationText, ageNote, price, note
    unclear   note (what is missing), url, when, locationText, ageNote
    in_app    eventId; addDates (days the app's entry lacks), note
    dropped   reason

Only the Python standard library is used.
"""

import argparse
import json
import re
import sys
import urllib.error
import urllib.request
from datetime import date

GROUPS = ("event", "regular", "unclear", "in_app", "dropped")
LABELS = ("fits now", "partly", "not stated", "for later", "outgrown")
# With these labels no child is inside the age range today: not kept.
AGE_DROPS = ("for later", "outgrown")
# What is sent to the app for a new event.
EVENT_FIELDS = (
    "title", "startDate", "endDate", "dates", "timeNote", "locationText", "placeId",
    "ageNote", "ageMin", "price", "bookingNote", "description",
)
DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")
# Two listings with the same title and place this close together are one run.
SAME_RUN_DAYS = 60


class Api:
    def __init__(self, base: str):
        self.base = base.rstrip("/")

    def call(self, method: str, path: str, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        request = urllib.request.Request(
            self.base + path, data=data, method=method,
            headers={"Content-Type": "application/json"} if data else {},
        )
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                return response.status, json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as error:
            try:
                return error.code, json.loads(error.read().decode("utf-8"))
            except ValueError:
                return error.code, {"error": str(error)}


def check(curated: dict) -> list:
    """Problems that make the file unsafe to publish."""
    problems = []
    window = curated.get("window") or {}
    for key in ("from", "to"):
        if not DAY.match(str(window.get(key, ""))):
            problems.append(f'window.{key} must be a day, YYYY-MM-DD')
    items = curated.get("items")
    if not isinstance(items, list) or not items:
        return problems + ["items is empty"]
    for number, item in enumerate(items, 1):
        where = f'item {number} ("{str(item.get("title", ""))[:40]}")'
        group = item.get("group")
        if group not in GROUPS:
            problems.append(f"{where}: group must be one of {', '.join(GROUPS)}")
            continue
        if not str(item.get("title", "")).strip():
            problems.append(f"{where}: no title")
        if not isinstance(item.get("rows", 1), int) or item.get("rows", 1) < 1:
            problems.append(f"{where}: rows must be a whole number, 1 or more")
        if group == "event":
            days = item.get("dates") or []
            if days:
                if not all(DAY.match(str(d)) for d in days):
                    problems.append(f"{where}: every entry of dates must be YYYY-MM-DD")
            elif not DAY.match(str(item.get("startDate", ""))):
                problems.append(f"{where}: an event needs dates or a startDate")
            if item.get("endDate") and not DAY.match(str(item["endDate"])):
                problems.append(f"{where}: endDate must be YYYY-MM-DD")
            if not item.get("url"):
                problems.append(f"{where}: an event needs the url of its page on the source")
            if item.get("label") not in LABELS:
                problems.append(f"{where}: label must be one of {', '.join(LABELS)}")
            elif item["label"] in AGE_DROPS:
                problems.append(f"{where}: the label is \"{item['label']}\", so no child is in its age range; it belongs in group dropped")
        if group == "regular" and item.get("label") in AGE_DROPS:
            problems.append(f"{where}: the label is \"{item['label']}\", so no child is in its age range; it belongs in group dropped")
        if group == "in_app" and not isinstance(item.get("eventId"), int):
            problems.append(f"{where}: in_app needs the eventId from the app")
        if group == "dropped" and not item.get("reason"):
            problems.append(f"{where}: dropped needs a reason")
    stands_for = sum(item.get("rows", 1) for item in items if isinstance(item.get("rows", 1), int))
    collected = curated.get("collected")
    if not isinstance(collected, int):
        problems.append("collected must be the number of rows the collector wrote")
    elif stands_for != collected:
        problems.append(
            f"the items stand for {stands_for} rows but {collected} were collected: "
            f"{abs(collected - stands_for)} rows are {'unaccounted for' if stands_for < collected else 'counted twice'}"
        )
    return problems


def first_day(item: dict) -> str:
    return min(item.get("dates") or [item.get("startDate") or "9999"])


def last_day(item: dict) -> str:
    return max(item.get("dates") or [item.get("endDate") or item.get("startDate") or "0000"])


def same_place(item: dict, existing: dict) -> bool:
    if item.get("placeId") and item.get("placeId") == existing.get("placeId"):
        return True
    ours, theirs = str(item.get("locationText") or "").strip().casefold(), str(existing.get("locationText") or "").strip().casefold()
    return bool(ours) and ours == theirs


def same_event(item: dict, existing: dict) -> bool:
    """A cautious match on the title. The time frames must overlap; when the
    place is the same too, they may lie up to SAME_RUN_DAYS apart, so a show
    that plays again two weeks later joins its entry instead of doubling it."""
    if str(item["title"]).strip().casefold() != str(existing["title"]).strip().casefold():
        return False
    existing_last = existing.get("endDate") or existing["startDate"]
    if first_day(item) <= existing_last and existing["startDate"] <= last_day(item):
        return True
    if not same_place(item, existing):
        return False
    gap = min(
        abs((date.fromisoformat(first_day(item)) - date.fromisoformat(existing_last)).days),
        abs((date.fromisoformat(existing["startDate"]) - date.fromisoformat(last_day(item))).days),
    )
    return gap <= SAME_RUN_DAYS


def days_to_add(existing: dict, days: list) -> list | None:
    """The `dates` to store so the app's event also covers `days`.
    None when nothing has to change; raises ValueError when it cannot be done
    without rewriting a date range."""
    days = sorted(set(days))
    if existing.get("dates"):
        merged = sorted(set(existing["dates"]) | set(days))
        return merged if merged != existing["dates"] else None
    start, end = existing["startDate"], existing.get("endDate") or existing["startDate"]
    if all(start <= d <= end for d in days):
        return None  # a continuous run that already covers them
    if start == end:
        return sorted({start} | set(days))
    raise ValueError("the app's entry is a date range that does not cover these days")


def source_pages(item: dict, have: tuple = ()) -> list:
    """The item's pages on the sources, the best one first: one per website,
    and none for a website already in `have`. München mit Kind has a page per
    day, so a show found again next week would otherwise collect a link for
    every run."""
    pages, sites = [], {host(page) for page in have}
    for page in [item.get("url")] + list(item.get("alsoOn") or []):
        if page and host(page) not in sites:
            pages.append(page)
            sites.add(host(page))
    return pages


def publish(curated: dict, api: Api, dry_run: bool) -> dict:
    result = {"added": [], "updated": [], "skipped": [], "failed": []}
    known = []
    for status in ("active", "rejected"):
        code, body = api.call("GET", f"/events?status={status}")
        if code != 200:
            raise SystemExit(f"Could not read the app's events ({code}): {body}")
        known += body
    by_id = {event["id"]: event for event in known}

    for item in curated["items"]:
        title = item["title"]
        if item["group"] == "event":
            match = next((e for e in known if same_event(item, e)), None)
            if match and match["status"] == "rejected":
                result["skipped"].append(f"{title}: removed by the owner before (id {match['id']})")
                continue
            if match:
                target, days = match, item.get("dates") or []
            else:
                body = {key: item[key] for key in EVENT_FIELDS if item.get(key) not in (None, "", [])}
                body["sourceUrls"] = source_pages(item)
                if item.get("organiserUrl"):
                    body["url"] = item["organiserUrl"]
                if dry_run:
                    result["added"].append(title)
                    continue
                code, answer = api.call("POST", "/events", body)
                if code == 201:
                    result["added"].append(title)
                    known.append(answer["event"])
                elif code == 409:
                    result["skipped"].append(f"{title}: {answer.get('error')}")
                else:
                    result["failed"].append(f"{title}: {answer.get('error', code)}")
                continue
        elif item["group"] == "in_app":
            target, days = by_id.get(item["eventId"]), item.get("addDates") or []
            if not target:
                result["failed"].append(f"{title}: the app has no event with id {item['eventId']}")
                continue
        else:
            continue

        # The event is in the app already. Add what this run learned and
        # leave everything the app has as it is.
        patch = {}
        if days:
            try:
                merged = days_to_add(target, days)
                if merged is not None:
                    patch["dates"] = merged
            except ValueError as error:
                result["skipped"].append(f"{title}: days not added to id {target['id']} ({error})")
        have = list(target.get("sourceUrls") or [])
        pages = have + source_pages(item, tuple(have))
        if pages != have:
            patch["sourceUrls"] = pages
        if item.get("organiserUrl") and not target.get("url"):
            patch["url"] = item["organiserUrl"]
        if not patch:
            continue
        what = ", ".join({"dates": "days", "sourceUrls": "source links", "url": "organiser's link"}[key] for key in patch)
        if dry_run:
            result["updated"].append(f"{title} (id {target['id']}): {what}")
            continue
        code, answer = api.call("PATCH", f"/events/{target['id']}", patch)
        if code == 200:
            result["updated"].append(f"{title} (id {target['id']}): {what}")
            target.update(answer["event"])
        else:
            result["failed"].append(f"{title}: {answer.get('error', code)}")
    return result


# ---------------------------------------------------------------------------
# Report
# ---------------------------------------------------------------------------

MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
WEEKDAYS = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")


def short_day(day: str, weekday: bool = True) -> str:
    parsed = date.fromisoformat(day)
    text = f"{parsed.day} {MONTHS[parsed.month - 1]}"
    return f"{WEEKDAYS[parsed.weekday()]} {text}" if weekday else text


def when(item: dict) -> str:
    if item.get("when"):
        return item["when"]
    days = item.get("dates") or []
    if days:
        text = ", ".join(short_day(d, weekday=len(days) == 1) for d in days[:8]) + (" ..." if len(days) > 8 else "")
    elif item.get("startDate"):
        start, end = item["startDate"], item.get("endDate")
        text = short_day(start) if not end or end == start else f"{short_day(start, False)} to {short_day(end, False)}"
    else:
        text = ""
    return ", ".join(part for part in (text, item.get("timeNote")) if part)


def host(url: str) -> str:
    return re.sub(r"^https?://(?:www\.)?([^/]+).*$", r"\1", url)


def cell(value) -> str:
    return str(value or "").replace("|", "/").replace("\n", " ").strip()


def table(items: list, with_label: bool) -> list:
    header = ["When", "Event", "Where", "Age", "Price", "Notes"]
    lines = ["| " + " | ".join(header) + " |", "|" + "---|" * len(header)]
    for item in sorted(items, key=first_day):
        link = item.get("organiserUrl") or item.get("url")
        name = f"[{cell(item['title'])}]({link})" if link else cell(item["title"])
        age = cell(item.get("ageNote")) or "not stated"
        if with_label and item.get("label") and item["label"] != "not stated":
            age = f"{age} ({item['label']})"
        notes = [cell(item.get("note"))]
        if source_pages(item):
            notes.append("Found on: " + ", ".join(f"[{host(page)}]({page})" for page in source_pages(item)) + ".")
        if item["group"] == "event" and not item.get("organiserUrl"):
            notes.append("No organiser's link.")
        lines.append("| " + " | ".join([
            cell(when(item)), name, cell(item.get("locationText")), age,
            cell(item.get("price")) or "not stated", " ".join(n for n in notes if n),
        ]) + " |")
    return lines


def report(curated: dict, result: dict, dry_run: bool, api_base: str) -> str:
    items = curated["items"]
    by_group = {group: [i for i in items if i["group"] == group] for group in GROUPS}
    rows = {group: sum(i.get("rows", 1) for i in by_group[group]) for group in GROUPS}
    merged = sum(i.get("rows", 1) - 1 for i in items)
    window = curated["window"]
    out = [
        f"# Events, {short_day(window['from'], False)} to {short_day(window['to'], False)} {window['to'][:4]}",
        "",
        f"Run on {date.today().isoformat()}. Sources read: {', '.join(curated.get('sourcesRead') or ['not recorded'])}.",
    ]
    if curated.get("sourcesLeftOut"):
        out.append("Left out: " + "; ".join(curated["sourcesLeftOut"]) + ".")
    out += [
        "Kept: everything for children that at least one of the children is old enough for. Taste was not applied.",
        "The facts come from the sources' listings. Nothing was confirmed on an organiser's page.",
        "",
        "## In the app" + (" (dry run: nothing was written)" if dry_run else ""),
        "",
        f"- App: {api_base}",
        f"- {'Would add' if dry_run else 'Added'} as new: **{len(result['added'])}** events. They carry the \"New\" mark until opened.",
        f"- {'Would add' if dry_run else 'Added'} days or links to events already there: {len(result['updated'])}.",
        f"- Skipped: {len(result['skipped'])}. Failed: {len(result['failed'])}.",
    ]
    for label, key in (("Skipped", "skipped"), ("Failed", "failed"), ("Updated", "updated")):
        out += [f"  - {label}: {line}" for line in result[key]]
    out += [
        "",
        "## Counts",
        "",
        "| | Items | Collected rows |",
        "|---|---|---|",
        f"| Events | {len(by_group['event'])} | {rows['event']} |",
        f"| Regular offers (not stored) | {len(by_group['regular'])} | {rows['regular']} |",
        f"| Unclear (not stored) | {len(by_group['unclear'])} | {rows['unclear']} |",
        f"| Already in the app | {len(by_group['in_app'])} | {rows['in_app']} |",
        f"| Dropped | {len(by_group['dropped'])} | {rows['dropped']} |",
        f"| **Collected** | | **{curated['collected']}** |",
        "",
        f"{merged} of the collected rows were the same event on another source and were merged.",
    ]
    if curated.get("sourceProblems"):
        out += ["", "## Source problems", ""] + [f"- {line}" for line in curated["sourceProblems"]]

    out += ["", "## Events", ""]
    for label in LABELS:
        chosen = [i for i in by_group["event"] if i.get("label") == label]
        if chosen:
            out += [f"### {label.capitalize()} ({len(chosen)})", ""] + table(chosen, with_label=False) + [""]
    for group, heading in (("regular", "Regular offers"), ("unclear", "Unclear")):
        if by_group[group]:
            out += [f"## {heading} ({len(by_group[group])})", "", "Not stored in the app.", ""]
            out += table(by_group[group], with_label=True) + [""]
    if by_group["in_app"]:
        out += [f"## Already in the app ({len(by_group['in_app'])})", ""]
        out += [f"- {cell(i['title'])} (id {i['eventId']})" + (f": {cell(i['note'])}" if i.get("note") else "") for i in by_group["in_app"]]
        out.append("")
    if by_group["dropped"]:
        out += [f"## Dropped ({len(by_group['dropped'])})", ""]
        reasons = {}
        for item in by_group["dropped"]:
            reasons.setdefault(item["reason"], []).append(cell(item["title"]))
        out += [f"- **{reason}:** {'; '.join(titles)}" for reason, titles in reasons.items()]
        out.append("")
    return "\n".join(out)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("curated", help="the filter step's JSON file")
    parser.add_argument("--api", required=True, help="API base, for example http://localhost:3002/api")
    parser.add_argument("--report", required=True, help="Markdown file to write")
    parser.add_argument("--dry-run", action="store_true", help="write nothing to the app")
    args = parser.parse_args()

    with open(args.curated, encoding="utf-8") as handle:
        curated = json.load(handle)
    problems = check(curated)
    if problems:
        print("curated.json is not ready. Nothing was written.")
        for problem in problems:
            print(f"  - {problem}")
        return 2

    result = publish(curated, Api(args.api), args.dry_run)
    with open(args.report, "w", encoding="utf-8") as handle:
        handle.write(report(curated, result, args.dry_run, args.api))

    verb = "would be" if args.dry_run else "were"
    print(f"{len(result['added'])} events {verb} added as new, {len(result['updated'])} already there got more days or links, "
          f"{len(result['skipped'])} skipped, {len(result['failed'])} failed.")
    for key in ("skipped", "failed"):
        for line in result[key]:
            print(f"  {key}: {line}")
    print(f"Report: {args.report}")
    return 1 if result["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
