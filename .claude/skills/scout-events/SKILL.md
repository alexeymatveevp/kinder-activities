---
name: scout-events
description: Find upcoming events for children in the Kinder Activities sources (Kindaling, muenchen.de, München mit Kind, Olympiapark and any other source stored in the app) and add them to the app. Collects every event listed for a time window, keeps the ones that are still ahead and suitable for children, stores them in the app marked as new, and writes a run report. Use this whenever the owner asks what is on, asks to scout, scan, check or read the sources, wants events for a weekend, a week or a month, or asks to find or add new events, even if they do not say "scout".
---

# Scout events

Read the sources stored in the app, collect the events they list for a time window, keep the ones that are still ahead and suitable for children, and **add them to the app**. The owner then sees them there with a "New" mark, opens the ones that interest them, and removes what is wrong.

Four parts, kept apart on purpose:

1. **Collect** is mechanical. A script reads the sources and returns compact rows. Do not read source pages yourself when the script can: a calendar lists hundreds of entries, and reading them as raw pages costs far more than reading rows.
2. **Filter** is judgement, and for now a narrow one: is it still ahead, can one still take part, is it suitable for children. **Taste is not applied here.** It is a separate step after the scout, the `judge-events` skill, which reads [TASTE.md](../../../TASTE.md). Do not rank, favour or drop anything for taste in this skill.
3. **Add details** is mechanical: a script opens the source page of each event that passed the filter and takes the link to the organiser's own website.
4. **Publish** is mechanical too. A script checks your filtered list, stores the events through the API and writes the report.

Running this skill is the owner's go-ahead to add events to their list; no further question is needed before publishing. If the owner asked only to look ("what would you find?", "report only"), publish with `--dry-run`.

What gets stored is what the **source** says. It was not confirmed on the organiser's page, and the app records that by leaving the event's "checked on" date empty.

## Before starting

- Read sections 2 and 3 of `RESEARCH_CRITERIA.md` (what counts as an event, the area, the children's ages). Taste is in `TASTE.md` and is the judge's job, not this skill's.
- Settle the **window**. Use what the owner said ("this weekend", "December"). If they gave none, take today plus 14 days and say so. A weekend is about 150 rows and two weeks about 300.
- Find the **API address**. The live one is in `deploy/SERVER.local.md` (not in git). Against the dev database it is `http://localhost:3002/api`. Use the live one unless the owner says otherwise.
- Pick a scratch folder for the working files (`rows.jsonl`, `curated.json`).

## Part 1: collect

1. Get the sources: `GET <api>/sources`. Every active source is read, unless the owner named some. One exception is written down in [references/sources.md](references/sources.md): the city-wide muenchen.de listing is left out by default.
2. Run the collector on all source URLs at once:

   ```bash
   python3 .claude/skills/scout-events/scripts/collect_events.py --from 2026-12-04 --to 2026-12-06 --out <scratch>/rows.jsonl <url> <url> ...
   ```

   Allow three to ten minutes and run it in the background. It pauses between requests, Kindaling needs one request per event, and München mit Kind sometimes takes half a minute per page. It prints a line as each source starts and finishes.
3. Read its summary before going on. The exit code is 1 when any source failed.
   - **`FAILED`** (a timeout, a network error): the rows are incomplete. Read that source again on its own with `--append`, and with a larger `--timeout` if it timed out. If it still fails, go on without it and list it under `sourceProblems`, so the report says the run lacks a source.
   - **`WARNING`** (no rows): look the source up in the reference file. Some sources carry no dated events (blogs, place lists), which is expected. A source that normally gives rows has probably changed its pages: the reference file records what each reader relies on and how many rows a known window gave.
   - **A source with no notes** is new. Follow "A new source" in the reference file and add what you learn there, so the next run does not start from zero.

**Rows.** One JSON object per event: `source`, `title`, `url`, `start`, `end`, `days`, `time`, `location`, `age`, `category`, `price`, `description`, and where the source publishes them `schedule`, `status`, `online`, `organiser_url`.

- All of it is the source's wording.
- `days` are the dates inside the window. `start` and `end` are the whole run as the source gives it, which can be a show's season or a weekly offer's years. Trust `days`.
- A row with a long `start` to `end` and no `days` cannot tell you whether it happens inside the window.
- `time` lists every different time slot ("10:00 / 11:30 / 13:30").
- `url` is the event's page **on the source**. `organiser_url` is the link that page gives to the organiser's own website; only Kindaling rows have it at this stage.

Articles on the sources (weekend tips, monthly highlights) are editorial picks from the same calendars. They are not read unless the owner asks for them.

## Part 2: filter

Also fetch what the app has: `GET <api>/events` and `GET <api>/events?status=rejected`.

Sort every collected row into exactly one group and write the result to `<scratch>/curated.json` (format below). Every row must be accounted for; the publish script refuses a file whose rows do not add up to the number collected. That is deliberate: nothing should vanish silently, and the report lists what was dropped so the owner can catch a wrong call.

### Drop (`group: "dropped"`, with a `reason`)

- **No day left in the window.**
- **Cannot take part any more**: `status` is "cancelled" or "sold out", or the listing's text says so. "Some dates sold out" is kept, with a `bookingNote`. When the row says nothing, keep it.
- **Not for children** (see below).
- **Not for the children's ages today** (see "Age" below). This is the owner's rule for events, written in section 3 of the criteria: an event the children are too young for is over before they grow into it.
- **Online only**: `online` is true, or the listing says so. The criteria exclude it.
- **Outside the area** in section 3 of the criteria. Some sources give only a venue name; when you cannot tell where it is, keep the row.
- **Removed by the owner before**: it matches a rejected event. The owner removed it once; it must not come back.

### Keep

- **`event`**: one-time events, and shows, markets or exhibitions with a limited run. **These are stored in the app.**
- **`regular`**: a standing offer of a place. It repeats every week or every day for months with no end in sight. By the criteria that is not an event, so it is listed in the report and not stored. Signals, strongest first: a `schedule` field; a run of many months with no `days`; wording such as "jeden Dienstag", "wöchentlich", "offener Treff", "offenes Angebot". A dated edition with its own title or theme ("Sunday family tour: Robotic Worlds") is an event even when the series is regular. When no source states a rhythm, it is an event.
- **`unclear`**: suitability for children, or whether it happens in the window, could not be decided from the row. Say what is missing in `note`. Listed in the report, not stored.
- **`in_app`**: it matches an active event in the app. Give its `eventId`. If the source shows days the app's entry lacks, list them in `addDates` and they are added.

### Is it for children?

- On a children's calendar (Kindaling, München mit Kind, the family section of muenchen.de) an entry is for children unless it says otherwise.
- On a general listing (Olympiapark, a city-wide "what's on") the opposite holds: keep an entry only when it is made for children or families, or is the kind of thing families take small children to (a Christmas market, a circus, a flea market). A concert by a band is not, however famous.
- **Stated for adults is a drop**: "für Erwachsene", 18+. These appear even on children's calendars (an evening talk, a parents' course).
- **"For adults with a baby" is for children**: the baby is the guest (a baby concert, a breastfeeding meetup).
- When torn between dropping and `unclear`, choose `unclear`. A wrong drop costs the owner an event; an extra line in the report costs them a second.

### Age

Measure the age the source states against the children's ages in section 3 of the criteria, and give every item a `label`:

| Label | When | Kept? |
|---|---|---|
| fits now | every child is inside the stated range, or the source says all ages ("für alle", "ganze Familie") | yes |
| partly | at least one child is inside the range, but not all | yes |
| not stated | the source gives no age; never guess one | yes |
| for later | every child is below the minimum | **dropped** |
| outgrown | every child is above the maximum | **dropped** |

With children aged 1 to 3: "ab 3" is partly, "0-24 Monate" is partly, "2-6" is partly; "ab 4", "ab 6" and "10-14" are for later; "1-12 Monate" is outgrown.

- The rule holds for events and for regular offers alike. Places are different (any age is kept there), but the scout does not add places.
- Use `reason: "for older children"` or `reason: "for younger children"`, so the report shows how much the rule removed.
- A range in the title counts ("Minikonzert (2–6 Jahre)") when the age field is empty.
- When two sources give different ages for the same event, the wider one decides whether it is kept; put both in `ageNote`.

### Matching and merging

Titles are a poor key. The same event is "„Rund um München“" on one source and "Nikolaus steam train" in the app. Match on **day, place and time**, then read the descriptions to be sure.

- **Across sources:** merge rows that are the same event into one item. Its `rows` is the number of rows it stands for. **Keep every source page**: the listing with the most detail is `url` and the others go in `alsoOn`. The owner sees all of them in the app as "Found on" links, so a page left out is a source they cannot tell the event came from. Take the wording from the row with more detail.
- **Against the app:** a match is `in_app`. A show stored on an earlier run and found again on later days is the usual case: give `addDates`.
- When the evidence is thin (same place and time, different titles and ages), do not merge. Two entries are better than one wrong one.

### The dates of an event

- **Separate days** (a show on 5, 6 and 12 December): give `dates` with the days you know, which are the days inside the window. Later runs add more.
- **A continuous run** (a Christmas market open daily from 27 November to 24 December): give `startDate` and `endDate` of the whole run, when the source states it.
- **One day**: `startDate` alone.
- Put clock times in `timeNote` ("10:00 / 14:15", "daily 12:00-21:00").

### curated.json

```json
{
  "window": {"from": "2026-12-04", "to": "2026-12-06"},
  "collected": 151,
  "sourcesRead": ["Kindaling", "München mit Kind", "muenchen.de (family)", "Olympiapark"],
  "sourcesLeftOut": ["muenchen.de city-wide listing: mostly for adults"],
  "sourceProblems": [],
  "items": [
    {"group": "event", "rows": 2, "label": "partly", "title": "Die Sterntaler",
     "dates": ["2026-12-06"], "timeNote": "15:00 / 17:30", "locationText": "Münchner Theater für Kinder, Dachauer Str. 46, München",
     "url": "https://www.kindaling.de/...", "alsoOn": ["https://muenchenmitkind.de/..."],
     "organiserUrl": "https://organiser.example/die-sterntaler",
     "ageNote": "ab 3 Jahren", "ageMin": 3, "price": "from 14 €", "description": "One sentence, in English."},
    {"group": "regular", "rows": 1, "label": "fits now", "title": "Indoor-Spielplatz", "when": "Fridays 09:15-11:15",
     "locationText": "Familienzentrum Trudering", "url": "https://...", "ageNote": "0-6"},
    {"group": "unclear", "rows": 1, "label": "not stated", "title": "Nikolauslauf", "when": "Sat 5 Dec, 14:30",
     "url": "https://...", "note": "A fun run on a general listing; no word on a children's race."},
    {"group": "in_app", "rows": 1, "title": "Nikolaus steam train", "eventId": 3, "addDates": ["2026-12-12"]},
    {"group": "dropped", "rows": 1, "title": "Holzwerkstatt", "reason": "for older children"},
    {"group": "dropped", "rows": 1, "title": "Chris Tall", "reason": "not for children"}
  ]
}
```

- `collected` is the number of rows the collector wrote (lines in `rows.jsonl`).
- Titles and venue names stay as the source writes them. `description`, `note` and `reason` are in English, one sentence.
- `ageNote` is the source's wording; `ageMin` only when it states a clear minimum.
- `organiserUrl`: copy a row's `organiser_url` when it has one. Leave it out otherwise; the next part fills it.
- `placeId` instead of `locationText` when the venue is a place in the app (`GET <api>/places`). Looking this up for every event is not worth it; do it for venues you recognise.
- With a few hundred rows, write the file with a small script of your own rather than by hand, and work through one source at a time.

## Part 3: add details

```bash
python3 .claude/skills/scout-events/scripts/add_details.py <scratch>/curated.json
```

For every `event` without an `organiserUrl`, the script opens its source pages (`url`, then `alsoOn`) and takes the link each source gives to the organiser's own website. It rewrites the file in place. Where the place so far is a bare venue name and the page has an address, it fills that in too.

This comes after the filter because it costs a request per event, and a weekend has about 150 collected rows but only some 30 kept events. It takes under a minute for those.

In the app, the event's title opens the organiser's page: that is where the owner finds the full programme, tickets and the latest word. The script lists the events it found no link for; their title will open the source page instead. A link it found is the first outside link in the event's text, or else the venue's website, so it can be a venue's home page or a ticket shop rather than the event's own page. If one is plainly wrong (an advertiser, a sponsor), remove `organiserUrl` from that item.

## Part 4: publish

```bash
python3 .claude/skills/scout-events/scripts/publish_events.py <scratch>/curated.json --api <api> --report docs/scout/<from>-to-<to>.local.md
```

Create `docs/scout/` if needed. The report is named after the window (`2026-12-04-to-2026-12-06.local.md`); `*.local.md` is git-ignored, so it stays on the owner's machine.

The script:

- stops and lists the problems if the file is incomplete or the rows do not add up; fix the file and run it again;
- adds every `event` to the app, where it is "New" until the owner opens it. The title links to `organiserUrl`, and `url` plus `alsoOn` are stored as the pages it was found on;
- adds `addDates` to events already there, and does the same when an `event` has the title and place of a stored one, so running twice does not double anything. Source pages the stored event lacks are added to it as well;
- skips an event the owner removed before;
- writes the report: what was added, the counts, source problems, the events by age label, the regular offers, the unclear ones and the dropped titles.

Add `--dry-run` to see the outcome and the report without writing to the app.

Then tell the owner, in a few lines: the window, how many events were added, how many were left out for age, what went wrong with a source, and where the report is. Do not repeat the list; it is in the app under Events, filter "New".

Then run the **judge** (`judge-events` skill) on the new events, unless the owner asked for the scout alone. It marks the ones that do not fit the owner's taste; they stay in the app under the "Отсеянные" (judged out) filter.

## Afterwards

- **A wrong entry**: the owner removes it in the app. It stays on record as removed, and later runs skip it.
- **Confirming an event** the owner cares about: open the organiser's own page, correct the entry with `PATCH <api>/events/<id>` (date, time, place, age, price; `url` becomes the organiser's page) and set `checkedAt` to today. If the organiser contradicts the source, the organiser wins.
- **Taste feedback** ("no theatre for 6+"): do not build it into this filter. Offer to record it in `TASTE.md`, which the judge reads.
