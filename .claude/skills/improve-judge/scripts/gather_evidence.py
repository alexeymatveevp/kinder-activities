#!/usr/bin/env python3
"""Gather the evidence for improving the judge: the owner's marks on events and
how the judge's verdicts compare with them.

Usage:
    python3 gather_evidence.py --api <api base> --taste TASTE.md --out <scratch>/evidence.json

Reads every event in the app (active and removed) and writes:

- "record": how the judge's verdicts compare with what the owner did:
    out  + interested                 judge wrong: it hid something the owner wanted
    keep + not interested or removed  judge wrong: it let through something unwanted
    out  + not interested or removed  judge right
    keep + interested                 judge right
    a verdict and no owner mark       not known yet
- "byRule": the same counts per rule the judge cited ("Rule 3", "Keep: ..."),
  so a rule that keeps causing misses stands out.
- "misses": every wrong verdict, with the judge's reason and the owner's
  reasons and note.
- "newEvidence": owner marks on events that TASTE.md does not cite yet
  (TASTE.md cites an event as "#<id>"). These are what the last improvement
  has not seen.
- "reasonCounts": how often each "Not interested" reason was picked.

Events the owner never marked and that are over are deleted by housekeeping,
so what is left of the judge's unmarked verdicts is only the upcoming ones.

Only the Python standard library is used.
"""

import argparse
import json
import re
import sys
import urllib.request
from collections import Counter, defaultdict

RULE = re.compile(r"^\s*(Rule\s*\d+|Keep)\b", re.I)


def get(base: str, path: str):
    with urllib.request.urlopen(base.rstrip("/") + path, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def owner_mark(e: dict):
    """What the owner did, as one word, or None."""
    if e.get("interested"):
        return "interested"
    if e.get("notInterested"):
        return "not interested"
    if e.get("status") == "rejected":
        return "removed"
    return None


def outcome(verdict, mark):
    if verdict is None:
        return None
    if mark is None:
        return "unknown"
    wanted = mark == "interested"
    if verdict == "out":
        return "wrong: hid a wanted event" if wanted else "right"
    return "right" if wanted else "wrong: let through an unwanted event"


def rule_of(reason) -> str:
    m = RULE.match(reason or "")
    if not m:
        return "(no rule named)"
    name = re.sub(r"\s+", " ", m.group(1)).capitalize()
    if "weak rule" in (reason or "").lower():
        name += " (weak)"
    return name


def row(e: dict) -> dict:
    keep = ("id", "title", "status", "startDate", "endDate", "dates", "timeNote", "locationText",
            "placeName", "ageNote", "price", "description", "url", "judgeVerdict", "judgeReason",
            "judgedAt", "interested", "notInterested", "notInterestedReasons", "userComment",
            "userRating", "rejectedAt")
    r = {k: e[k] for k in keep if e.get(k) not in (None, "", [], False)}
    if r.get("description"):
        r["description"] = r["description"][:300]
    return r


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--api", required=True)
    parser.add_argument("--taste", required=True, help="path to TASTE.md")
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    events = get(args.api, "/events") + get(args.api, "/events?status=rejected")
    with open(args.taste, encoding="utf-8") as f:
        cited = {int(n) for n in re.findall(r"#(\d+)\b", f.read())}

    record = Counter()
    by_rule = defaultdict(Counter)
    misses, new_evidence = [], []
    reasons = Counter()
    for e in events:
        mark = owner_mark(e)
        verdict = e.get("judgeVerdict")
        result = outcome(verdict, mark)
        if result:
            record[f"{verdict} / {result}"] += 1
            by_rule[rule_of(e.get("judgeReason"))][result] += 1
        if result and result.startswith("wrong"):
            misses.append({**row(e), "owner": mark, "outcome": result})
        if e.get("notInterested"):
            for r in e.get("notInterestedReasons") or ["(no reason)"]:
                reasons[r] += 1
        has_evidence = mark or e.get("userComment") or e.get("userRating") is not None
        if has_evidence and e["id"] not in cited:
            new_evidence.append({**row(e), "owner": mark or "note or rating only"})

    out = {
        "events": len(events),
        "judged": sum(1 for e in events if e.get("judgeVerdict")),
        "record": dict(record),
        "byRule": {k: dict(v) for k, v in sorted(by_rule.items())},
        "misses": misses,
        "newEvidence": new_evidence,
        "reasonCounts": dict(reasons),
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)

    print(f"{out['events']} events in the app, {out['judged']} with a verdict")
    if record:
        print("judge's record:")
        for k, n in sorted(record.items()):
            print(f"  {n:4}  {k}")
        print("by rule:")
        for rule, counts in out["byRule"].items():
            print(f"  {rule}: " + ", ".join(f"{n} {k}" for k, n in sorted(counts.items())))
    print(f"{len(misses)} misses")
    for m in misses:
        print(f"  #{m['id']} {m['title']}: judge {m.get('judgeVerdict')} ({m.get('judgeReason')}), owner {m['owner']}"
              + (f" — \"{m['userComment']}\"" if m.get("userComment") else ""))
    print(f"{len(new_evidence)} owner marks not cited in TASTE.md yet")
    for n in new_evidence:
        extra = ", ".join(n.get("notInterestedReasons") or [])
        print(f"  #{n['id']} {n['title']}: {n['owner']}" + (f" ({extra})" if extra else "")
              + (f" — \"{n['userComment']}\"" if n.get("userComment") else ""))
    print(f"written to {args.out}")


if __name__ == "__main__":
    sys.exit(main())
