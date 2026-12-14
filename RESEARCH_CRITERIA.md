# Research criteria

What the research for this app is looking for, and how to decide whether a finding belongs in it. This file is the brief for any person or agent that adds, checks or removes entries.

Status: confirmed by the owner on 2026-11-30. The open points in section 8 are still undecided.

## 1. Goal

Two collections, kept separately:

1. **Places**: every place worth visiting with the children, gathered in one list, so that for any free day it is possible to look up where to go and what there is to do there.
2. **Events**: interesting one-time opportunities coming up nearby, shown while they are still ahead and dropped once they are over.

## 2. What counts as what

### Place

A place is a fixed location that exists independently of any single event. You can go there on an ordinary day.

It is still a place when:

- it is **seasonal** (a ski area closed in summer, an outdoor pool closed in winter). Record the season.
- it needs **registration or a ticket booked ahead**. Record that.
- it is outdoors with no building, as long as it has a **named, fixed spot** (a playground, a sledding hill, a trail with a named start).
- its main draw is a **regular offer** such as a weekly class, a course or a changing programme (a gymnastics club, a swim school, a theatre). The offer is recorded on the place.

Test: "If nothing special is happening, can we still go there and do something?" If yes, it is a place.

### Event

An event is a one-time opportunity with a time frame of one day or several days, after which it is over.

- It may happen **at a known place** (Nikolaus at the zoo), at **some other location** (a Christmas house in a private garden) or **outdoors with no venue** (a lantern walk).
- Longer runs with a clear end still count: a Christmas market, a festival, a temporary exhibition.
- A repeating date (a flea market every first Saturday) is recorded as an event with its next date and its rhythm.
- An event must have **a date**. Without a date it is only a lead.
- An event that has **already ended** is not recorded.

Test: "Does it end?" If yes, it is an event.

### Neither

These never become entries:

- **Sources**: aggregators, articles, blogs, event calendars. They are read to find places and events, and kept in a separate source list if they are worth re-reading.
- **Useful links** (added 2026-12-01): pages that are not bound to a particular place and are not an event, but are useful to open and keep bookmarked. Examples from the owner: Spielplatz München, Familienzentrum München. They are kept in their own list and are not read for findings.
- **Regions and general ideas**: "Tegernsee", "Bavarian Forest", "go sledding".
- **Accommodation**: hotels, holiday farms and flats, huts for overnight stays. Campsites are the exception and count as places (see [TASTE.md](TASTE.md), section 10).
- **Online-only offers**.
- **Things for adults only**.

A page that lists several places yields several place candidates. It is never stored as one place.

## 3. Scope

- **Area**: up to about 2 hours' drive from Vaterstetten. Travel is by car.
- **Distance versus effort**: within about 30 minutes anything worthwhile qualifies. Beyond about 1 hour a place should be worth most of a day, or combine well with something else nearby.
- **Ages**: the children are currently 1 to 3.
  - **Places**: age is **never a reason to exclude** a place. A place for older children is kept and labelled "for later", because the children will grow into it.
  - **Events** (changed 2026-12-01): an event is kept only when at least one of the children is inside its stated age range today. An event from 4, from 6, or for 10 to 14 is left out: by the time the children are old enough, it is over. An event with no stated age, or for all ages, is kept. Examples the owner turned down for this reason: a dusk hike for 10 to 14, a wood workshop from 6, cookie baking from 6, a children's cinema screening from 6.
- **Language**: listings are mostly German. Russian-language groups and classes are a plus.

## 4. What to record

### For a place

| Field | Notes |
|---|---|
| Name and town | The venue's own name. |
| Official website | The venue's own site. An aggregator listing is only a fallback and must be marked as such. |
| What there is to do | One or two sentences, concrete: animals to feed, a toddler area, a carousel. |
| Ages | Minimum age if stated. Label: fits now (1-3), partly, for later. Say whether the source states it or it is inferred. |
| Indoor or outdoor | Decides whether it works in bad weather. |
| Season and opening hours | Including "closed in winter" and similar. |
| Price | Adults, children, and from what age children pay. |
| Booking | Walk-in, or registration needed and how far ahead. |
| Distance | Driving time from home. |
| Regular offers | Classes, courses, programme page, if any. |
| Practical notes | Cash only, no strollers, food on site, parking. |
| Checked on | Date the facts were last confirmed on the official site, with the page they came from. |

### For an event

| Field | Notes |
|---|---|
| Title | |
| Date and time | Start and end. |
| Where | Linked to a place in the list when it happens at one; otherwise an address or meeting point. |
| What it is | One sentence. |
| Ages | As for places. |
| Price and booking | Including a registration deadline or "sold out". |
| Link | The organiser's page if possible. |
| Found on | The source and the date it was read. |

### Time frames (added 2026-11-30)

Knowing **when** something is available matters as much as what it is. The owner wants to see what is about to open, what is about to end, and when to start preparing.

Record these dates whenever the source gives them:

| Date | Applies to | Example |
|---|---|---|
| Opens / starts | Events and seasonal places | Ice rink opens 13 November; ski area opens for the season; amusement park season starts 20 March |
| Closes / ends | Events and seasonal places | Ice rink closes 10 January; last day of the ski season |
| Prepare from | Anything that needs action ahead | Date from which a campsite takes bookings for summer; registration deadline; ticket sale start |

- A seasonal place usually repeats every year. Record this season's exact dates when announced; until then keep the usual months and mark them as approximate.
- A missing closing date is recorded as "not announced", not guessed.
- From these dates the app derives a status: opens in N days, open now, ends in N days, closed until a date, book from a date.

## 5. Quality rules

1. **Real**: a place needs an official website or a map listing that confirms it exists. Otherwise it stays a lead.
2. **Confirmed, with a date**: facts such as hours and prices count only when read on the venue's own page, and carry the date they were checked. Events found by the scout are the exception (added 2026-12-01): they are stored as the source lists them, without a checked date, and count as not confirmed until someone reads the organiser's page.
3. **No guessing**: a missing age, price or date stays empty. It is not filled in from general knowledge without saying so.
4. **One entry per place**: the same venue found under different names or on different sites is merged.
5. **Rejected stays rejected**: something the owner removed is remembered and not proposed again.
6. **Events expire**: once the end date has passed the event leaves the list.

## 6. Taste

Moved to [TASTE.md](TASTE.md) on 2026-12-14: what the owner likes and does not like, the examples, the watched places, and the rules the judge applies to new events.

## 7. Topic notes

Moved to [TASTE.md](TASTE.md), section 10 (winter: skiing and sliding; summer: nature places and campsites).

## 8. Open points

- Campsites: tent, camper van or rented cabin? Does the 2-hour limit apply, or may an overnight trip be further away?
- Campsites: what matters most on site (lake or pool, playground, animals, shade, quiet)?

- Is there a price above which something is not worth proposing?
- Do weekday-only offers matter, or mainly weekends and holidays?
