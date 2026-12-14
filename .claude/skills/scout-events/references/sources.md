# Sources: how each one is read

Notes for the scout. One section per website: what it is, how `scripts/collect_events.py` reads it, and what to check when it stops working. The counts are from runs on 2026-12-01, for the window 1 to 14 December 2026 unless a line says otherwise; use them to judge whether a later result looks plausible.

The list of sources itself lives in the app (`GET <api>/sources`). This file only knows how to read them.

## Contents

- [muenchen.de](#muenchende)
- [München mit Kind (HIMBEER)](#münchen-mit-kind-himbeer)
- [Kindaling](#kindaling)
- [Olympiapark](#olympiapark)
- [Sources without dated events](#sources-without-dated-events)
- [A new source](#a-new-source)

## muenchen.de

The city portal's event search. Two listings are stored as sources:

| Listing | What it is | Two weeks gave |
|---|---|---|
| `/veranstaltungen/event/familie-kinder` | The family and children category | 17 events (64 time slots) |
| `/veranstaltungen/event/wochenende` | Everything in the city, all audiences | more than 320 events (1,242 time slots), cut off at 40 pages |

- **Read with:** plain HTTP. No browser needed.
- **How:** the search form's query. Dates go in `field_subevent_start_date_value_1[date]` and `field_subevent_end_date_value[date]` (`YYYY-MM-DD` works), paging in `page` (starts at 0, 30 per page).
- **The category is in the query, not in the path.** As soon as any query parameter is present, the path alone returns every event in the city. The reader adds `field_category_one_target_id[0]=27895` and `field_category_two_target_id=Familie / Kinder (27895)` when the path contains `familie-kinder`. If the family listing suddenly returns hundreds of rows, that category id has changed: open the listing in a browser, go to page 2 and copy the parameters from the address.
- **One event appears once per time slot.** A workshop twice a day for two weeks is 28 list entries. The reader folds them by link (or by title when an entry has no link) and keeps the days in `days`.
- **`start` and `end` are the whole run** of a show ("4 Dec to 6 Jun"), not the days it plays. Use `days`.
- **Fields in the list:** title, link, run dates, time, venue. No age and no price; those are on the event page.
- **Organiser's link:** on the event page, in the text (for the Himmelswerkstatt, the registration link to the Kindermuseum). `add_details.py` takes the first link inside `<main>` that leaves muenchen.de. An entry without a page of its own has none.
- **Most entries have no page of their own.** Theatre shows in particular are a title without a link (9 of 11 rows on one weekend). Their row links to the listing, and the venue's own site is the place to confirm them.
- **For some venues the run is the venue's season.** Every Münchner Marionettentheater show carries the same "4 Dec to 6 Jun". It says nothing about that show.
- **The general listing** is mostly concerts, tours and talks for adults. The family category is the city's own selection from the same data, so the general listing adds little for a lot of reading. Leave it out unless the owner asks for it, and say in the report that it was left out. The cost: an event for everyone that the city did not file under family, such as a Christmas market, is only in the general listing. (In the app this source is named "Infopoint Museums", which does not describe it.)

## München mit Kind (HIMBEER)

A family magazine with the largest children's calendar of the four. The stored source URL is its articles page (`/termine/`); the reader ignores the path and reads the calendar.

- **Read with:** plain HTTP. The calendar page fills its list by script, but the same list is served as HTML once the query names a date range.
- **How:** `/veranstaltungskalender/?id=1&ajax=1&view=list&limit=18&order=ASC&orderby=event_start_date,event_start_time,event_name&von=YYYY-MM-DD&bis=YYYY-MM-DD&seite=N`. 18 entries per page whatever `limit` says. The last page number is the highest `seite=` in the paging links.
- **Markup:** each entry is `<article class='em-event grid'>` with single-quoted attributes. Inside: `entry-title` (title and link), and spans `time`, `date`, `cat`, `age`, plus `location` and `content`.
- **One entry per event per day.** The reader folds by title and venue.
- **Two weeks gave:** 241 events. 138 on one day only, 96 on two to four days, 7 on five or more. One weekend (4 to 6 December) gave 98.
- **Speed varies a lot.** A page came back in two seconds on one run and in 30 to 60 seconds an hour later. The collector waits up to 120 seconds per page and tries once more; if it still fails, read this source again on its own with `--append`.
- **The venue is a name only.** No town and no address, and a few entries have no venue at all. The area check has to rest on what the venue is known to be; the event page's schema.org data has the full address when it matters.
- **Nothing marks a regular offer.** A weekly playgroup and a one-time show look the same in the list. Go by the description ("jeden", "wöchentlich", "offenes Angebot"), and by the link: a counter before the date, as in `indoor-spielplatz-6-2026-12-04`, means the entry has been published many times.
- **Fields:** title, link, day, time, category, age, venue, a one-line description. No price.
- **Age is stated on nearly every entry** ("ab 4 Jahren", "von 1-3 Jahre", "für alle"). A few entries are "für Erwachsene"; those are not for children.
- **Each event page** has schema.org Event data and usually a link to the organiser.
- **Organiser's link:** the event text often ends with "Weitere Infos gibt's hier", linking to the event on the organiser's site. Below the text, a block `class = "local-info"` holds the venue's address and its website. `add_details.py` takes the first outside link in the text and falls back to the venue's website; it also takes the address. On one weekend this gave a link for all 26 events; most led to the event on the organiser's site, a few to a venue's home page.
- The articles under `/termine/` (weekend tips, monthly highlights, "Mini-Tipps" for babies and toddlers) are editorial picks from the same calendar. They are worth reading by hand when the owner wants a short list; the reader does not parse them.

## Kindaling

A booking platform for children's activities. Many entries can be booked on Kindaling itself.

- **Read with:** plain HTTP.
- **How:** `/veranstaltungen/muenchen?q[for_date_range][]=YYYY-MM-DD&q[for_date_range][]=YYYY-MM-DD&page=N`. About 12 to 15 cards per page. There is no page count: the reader goes on while the page links to the next one and still brings new cards.
- **The list has no dates.** A card gives title, age, tags, district and a "from" price. The reader therefore opens every event page and takes its schema.org Event data (dates, venue with address, age range, prices, description). That is one request per event, which is why Kindaling is the slow source.
- **Two weeks gave:** 70 events on 8 list pages. One weekend gave 37, in one to four minutes.
- **A long window comes back short.** On 2026-12-13, 13 December to 31 January gave 52 events, all of them in December, while January alone gave 59. Read a window longer than about three weeks in parts (one collector run per month, `--append` or merge by `url`) and join the days of rows with the same link. Both parts together gave 91 events.
- **A page with several dates carries one Event object per date**, and two for two slots on one day. The reader takes all of them: `days` are the dates inside the window, `time` every slot. Reading only the first object loses every show whose first date is before the window.
- **A weekly offer carries one object for the whole series** ("2022-09-08 to 2027-12-01") with a schedule. It arrives with no `days`, a long `start` to `end`, and a `schedule` such as "weekly Fri 07:00-15:00". That combination is a regular offer.
- **The real title is the page heading.** The list card and the structured data both carry a generic search title ("Kindertheater in München für die ganze Familie"); the `<h1 class="activity__description__title">` has the name ("Pettersson und Findus feiern Weihnachten"). The reader uses the heading.
- **Age is written as a range, and an open one ends in a dash:** "2-6" is two to six, "6-" is from six. Many rows have no age at all, only tags such as "#Baby & Kleinkind" or "#Schulkind"; a tag is a hint, not a stated age.
- **`status` and `online`** come from the structured data: `eventStatus`, the `availability` of the offers, and `eventAttendanceMode`. Kindaling is the only source that publishes them.
- **Roughly a third are regular offers**: open meetups, weekly playgroups, standing workshops.
- **Organiser's link:** the booking button, `<a id="listing-cta-btn-external">`, when tickets are sold by the organiser. The collector reads it from the page it opens anyway, so Kindaling rows arrive with `organiser_url`. An event booked on Kindaling itself has no such button, and its Kindaling page is the place to book. The page's `organizer.url` is no use: it points to Kindaling's own provider page.
- **Other cities:** the reader is fixed to the München listing.

## Olympiapark

The venue's own programme: concerts, shows and sports in the halls and the park.

- **Read with:** plain HTTP. The site is a browser app, but the server sends every list page with schema.org Event data inside.
- **How:** `/de/veranstaltungen?page=N`, 20 events per page in date order. The reader stops once a page starts after the window.
- **Fields:** title, start and end with time, hall. No link per event in that data (the row links to the listing), no age, no price.
- **Two weeks gave:** 9 events. One was a flea market and one a fun run; the rest were concerts and comedy for adults.
- **A recurring event is one entry spanning the year.** "Flohmarkt im Olympiapark" arrives as 9 January to 19 December with no days. Whether it takes place inside the window is only on its page.
- This is a general listing. Expect to keep one or two rows per month.

## Sources without dated events

These are stored as sources because they are worth re-reading for **places**. The collector finds no events on them and prints a warning; that is expected.

| Source | What it is |
|---|---|
| The Urban Kids (`theurbankids.com`) | Articles listing excursion destinations around Munich |
| Ich spring im Dreieck (`ichspringimdreieck.de`) | A blog by two mothers; posts about outings and seasonal tips |

A seasonal post ("Christmas markets with children") can mention dated events. It has to be read as an article, by a person or by you; treat what it says as a lead like any other.

## A new source

When the collector prints "no reader for this site":

1. **Look at what it found.** The generic reader fetches the one URL and takes any schema.org Event data (JSON-LD). If the rows look right and the source is small, that may be all it needs.
2. **Otherwise find where the list comes from**, in this order, cheapest first:
   - Fetch the page with `curl` and search it for `application/ld+json`, for `itemtype="https://schema.org/Event"`, and for the first event title you can see in a browser. If the title is in the HTML, the list can be parsed.
   - Look for a date-range search form or paging links. Their parameters usually give a URL that returns exactly the window (both muenchen.de and München mit Kind were found this way).
   - Look for a feed: `.ics`, RSS, or a `wp-json` route on WordPress sites.
   - If the title is not in the HTML at all, the list is loaded by script. Open the page with the browser tools and read the network requests for the call that returns the events; often it is a JSON endpoint that can be fetched directly.
3. **Find the organiser's link** on one of its event pages, and add the host to `page_details()` in `collect_events.py`. Without that, the source's events open the source page instead of the organiser's.
4. **Decide whether it deserves a reader.** A source that will be read every week does: add a function to `collect_events.py` next to the others and register its host in `READERS`. A source read once does not: read it with the browser tools.
5. **Write a section here**, in the same shape as the ones above: how it is read, what the fields mean, what misleads, and how many rows a known window gave.
