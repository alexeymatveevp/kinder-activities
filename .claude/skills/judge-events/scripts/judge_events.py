#!/usr/bin/env python3
"""Prepare the events for the judge, and store the judge's verdicts.

Usage:
    python3 judge_events.py prepare --api <api base> --out <scratch>/to_judge.json [--all]
    python3 judge_events.py publish <scratch>/to_judge.json <scratch>/verdicts.json \
        --api <api base> --report docs/scout/judge-<day>.local.md [--dry-run]

prepare
    Reads the app's events and writes the ones to judge as compact rows: every
    active event that is not over, is not a place's season, has no verdict yet
    and that the owner has not marked (interested or not interested: their
    mark already says what the judge would guess). With --all, events that
    already have a verdict are judged again, for when TASTE.md has changed.
    It also lists the judge's misses so far: events judged out that the owner
    marked interested, and events judged keep that the owner marked not
    interested or removed. Those are read first, to correct TASTE.md.

publish
    Checks verdicts.json against the prepared file (one verdict per event,
    "keep" or "out", a reason for every "out") and stores each verdict through
    POST /api/events/<id>/judge. With --dry-run nothing is written. Writes a
    Markdown report either way.

verdicts.json:
    {"verdicts": [{"id": 101, "verdict": "out", "reason": "Rule 1: a nativity workshop of the Diözesanmuseum."},
                  {"id": 102, "verdict": "keep", "reason": "Kasperl theatre in a café."}]}

Only the Python standard library is used.
"""

import argparse
import json
import sys
import urllib.error
import urllib.request
from collections import Counter
from datetime import datetime
from zoneinfo import ZoneInfo

VERDICTS = ("keep", "out")
# What the judge needs to see of an event. Kept short: a run judges a hundred.
ROW_FIELDS = ("id", "title", "dates", "startDate", "endDate", "timeNote", "locationText",
              "placeName", "ageNote", "price", "description", "url")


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

    def get(self, path: str):
        code, body = self.call("GET", path)
        if code != 200:
            sys.exit(f"GET {path} failed ({code}): {body}")
        return body


def today() -> str:
    return datetime.now(ZoneInfo("Europe/Berlin")).date().isoformat()


def last_day(event: dict) -> str:
    if event.get("dates"):
        return max(event["dates"])
    return event.get("endDate") or event.get("startDate") or ""


def is_over(event: dict, day: str) -> bool:
    """Over when its last day is before today. An event with no end
    announced is not over. Seasons are skipped before this is asked."""
    if not event.get("dates") and event.get("endDate") is None:
        return False
    return last_day(event) < day


def compact(event: dict) -> dict:
    row = {f: event[f] for f in ROW_FIELDS if event.get(f) not in (None, "", [])}
    if row.get("dates"):
        row.pop("startDate", None)
        row.pop("endDate", None)
    if row.get("description"):
        row["description"] = row["description"][:300]
    return row


def misses(events: list) -> list:
    found = []
    for e in events:
        verdict = e.get("judgeVerdict")
        if verdict == "out" and e.get("interested"):
            found.append({"id": e["id"], "title": e["title"], "judge": "out", "owner": "interested",
                          "judgeReason": e.get("judgeReason"), "ownerNote": e.get("userComment")})
        elif verdict == "keep" and (e.get("notInterested") or e.get("status") == "rejected"):
            owner = "not interested" if e.get("notInterested") else "removed"
            if e.get("notInterestedReasons"):
                owner += " (" + ", ".join(e["notInterestedReasons"]) + ")"
            found.append({"id": e["id"], "title": e["title"], "judge": "keep", "owner": owner,
                          "judgeReason": e.get("judgeReason"), "ownerNote": e.get("userComment")})
    return found


def prepare(args):
    api = Api(args.api)
    active = api.get("/events")
    removed = api.get("/events?status=rejected")
    day = today()
    rows, skipped = [], Counter()
    for e in active:
        if e.get("kind") == "season":
            skipped["season"] += 1
        elif is_over(e, day):
            skipped["over"] += 1
        elif e.get("interested") or e.get("notInterested"):
            skipped["marked by the owner"] += 1
        elif e.get("judgeVerdict") and not args.all:
            skipped["already judged"] += 1
        else:
            rows.append(compact(e))
    out = {"day": day, "api": args.api, "all": args.all, "events": rows, "misses": misses(active + removed)}
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    print(f"{len(rows)} events to judge, written to {args.out}")
    if skipped:
        print("skipped: " + ", ".join(f"{n} {why}" for why, n in skipped.items()))
    print(f"{len(out['misses'])} judge misses so far" + (": read them first" if out["misses"] else ""))
    for m in out["misses"]:
        print(f"  #{m['id']} {m['title']}: judge {m['judge']}, owner {m['owner']}")


def check(prepared: dict, verdicts: list) -> list:
    problems = []
    wanted = {e["id"] for e in prepared["events"]}
    seen = Counter(v.get("id") for v in verdicts)
    for v in verdicts:
        where = f"verdict for id {v.get('id')}"
        if v.get("id") not in wanted:
            problems.append(f"{where}: not among the prepared events")
        if v.get("verdict") not in VERDICTS:
            problems.append(f"{where}: verdict must be keep or out")
        if v.get("verdict") == "out" and not str(v.get("reason") or "").strip():
            problems.append(f"{where}: an out needs a reason")
    problems += [f"id {i}: {n} verdicts" for i, n in seen.items() if n > 1]
    problems += [f"id {i}: no verdict" for i in sorted(wanted - set(seen))]
    return problems


def report(prepared: dict, verdicts: list, stored: int, failed: list, dry_run: bool) -> str:
    titles = {e["id"]: e for e in prepared["events"]}
    out = [v for v in verdicts if v["verdict"] == "out"]
    keep = [v for v in verdicts if v["verdict"] == "keep"]
    lines = [
        f"# Judge run, {prepared['day']}",
        "",
        f"Judged {len(verdicts)} events against TASTE.md" + (" (all, again)" if prepared.get("all") else " (new ones)") + ".",
        "Events judged out are not removed: the app hides them and lists them under the \"Отсеянные\" (judged out) filter. "
        "Press Interested there on anything the judge got wrong.",
        "",
        f"- Kept: **{len(keep)}**",
        f"- Out: **{len(out)}**",
        f"- {'Would be stored' if dry_run else 'Stored'}: {stored}. Failed: {len(failed)}.",
    ]
    for f in failed:
        lines.append(f"  - Failed: #{f[0]}: {f[1]}")
    lines += ["", "## Out", "", "| Event | When | Reason |", "|---|---|---|"]
    for v in sorted(out, key=lambda v: v["reason"]):
        e = titles[v["id"]]
        when = ", ".join(e.get("dates") or [e.get("startDate", "")])[:40]
        lines.append(f"| {e['title']} (#{e['id']}) | {when} | {v['reason']} |")
    lines += ["", "## Kept", ""]
    for v in keep:
        e = titles[v["id"]]
        lines.append(f"- {e['title']} (#{e['id']})" + (f": {v['reason']}" if v.get("reason") else ""))
    if prepared["misses"]:
        lines += ["", "## Judge misses so far", "", "| Event | Judge said | Owner | Judge's reason | Owner's note |", "|---|---|---|---|---|"]
        for m in prepared["misses"]:
            lines.append(f"| {m['title']} (#{m['id']}) | {m['judge']} | {m['owner']} | {m.get('judgeReason') or ''} | {m.get('ownerNote') or ''} |")
    return "\n".join(lines) + "\n"


def publish(args):
    with open(args.prepared, encoding="utf-8") as f:
        prepared = json.load(f)
    with open(args.verdicts, encoding="utf-8") as f:
        verdicts = json.load(f).get("verdicts") or []
    problems = check(prepared, verdicts)
    if problems:
        print("Not stored; fix verdicts.json first:")
        for p in problems:
            print("  - " + p)
        sys.exit(1)
    api = Api(args.api)
    stored, failed = 0, []
    for v in verdicts:
        if args.dry_run:
            stored += 1
            continue
        body = {"verdict": v["verdict"], "reason": (v.get("reason") or "").strip() or None}
        code, answer = api.call("POST", f"/events/{v['id']}/judge", body)
        if code == 200:
            stored += 1
        else:
            failed.append((v["id"], answer.get("error") or code))
    text = report(prepared, verdicts, stored, failed, args.dry_run)
    with open(args.report, "w", encoding="utf-8") as f:
        f.write(text)
    outs = sum(v["verdict"] == "out" for v in verdicts)
    print(f"{len(verdicts)} judged: {len(verdicts) - outs} kept, {outs} out. "
          f"{'Would store' if args.dry_run else 'Stored'} {stored}, failed {len(failed)}.")
    print(f"Report: {args.report}")
    if failed:
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("prepare", help="write the events to judge")
    p.add_argument("--api", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--all", action="store_true", help="judge again events that already have a verdict")
    p.set_defaults(run=prepare)
    q = sub.add_parser("publish", help="store the verdicts and write the report")
    q.add_argument("prepared")
    q.add_argument("verdicts")
    q.add_argument("--api", required=True)
    q.add_argument("--report", required=True)
    q.add_argument("--dry-run", action="store_true")
    q.set_defaults(run=publish)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
