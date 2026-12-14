# Taste

What the owner likes and does not like, for places and events. [RESEARCH_CRITERIA.md](RESEARCH_CRITERIA.md) says what *may* go in the app (what counts as a place or an event, the area, the children's ages). This file says what is *worth* proposing.

Who reads it:

- **The judge** (`.claude/skills/judge-events/`): after each scout run it reads the new events against sections 2 to 4 and marks the ones that do not fit. A marked event is not removed; the app hides it from the lists and shows it under the **Judged out** filter.
- **The improve-judge skill** (`.claude/skills/improve-judge/`): it compares the judge's verdicts with the owner's marks and corrects this file (section 5).
- **Anyone researching places**: sections 6 to 10.

This file grows from evidence. Write down what the owner said or did, and *why*, with the date. A rule without a reason cannot be weighed against the next case.

## 1. Where the evidence comes from

| Evidence | Where it is | Weight |
|---|---|---|
| **Interested**, with an optional note | `events.interested`, `userComment` | Strong. The note says why |
| **Not interested**, with reasons and a note | `events.notInterested`, `notInterestedReasons` (far, age, timing, not-event, details), `userComment` | Strong when there is a note or a reason; "details" is about the data, not taste |
| **Removed** without a reason | `events.status = 'rejected'` | Weak. Several removals of the same kind of event make a pattern |
| **Interested on an event the judge marked out** | `judgeVerdict = 'out'` and `interested` | A judge miss. Correct the rule that caused it (section 11) |
| **Not interested on an event the judge kept** | `judgeVerdict = 'keep'` and `notInterested` | A judge miss the other way. Add or sharpen a rule |
| Place ratings and notes | `places.userRating`, `userComment` | For places; see section 6 |

All marked events stay in the database (housekeeping never deletes them) and are listed in the app under the **Marked** filter.

## 2. Events: what the owner likes

Distilled on 2026-12-14 from 9 marked and 13 removed events, and from what the owner stated on 2026-11-30. The notes are quoted in English; the owner wrote them in Russian.

- **Gatherings where children and parents meet other families.** The shared moment matters more than the programme. Lichterhäuschenfest (#1): "the children come together, look at the lights and meet other parents; that is always great". Lantern walks, St. Martin, Lucia, Easter egg hunts and similar small rituals belong here (see section 9).
- **Any ride on a train, boat or plane.** Nikolaus steam train (#2): "any such trips on trains, boats, planes are great". Broader than historic vehicles: a boat trip or a sightseeing flight counts too.
- **Themed markets, above all on a theme the owner loves.** Harry Potter Christmas market (#10): "a great themed Christmas market, and I like everything Harry Potter". Christmas markets with something for children belong here.
- **Small local theatre.** Kasperletheater at Café Gans am Wasser (#41): "local theatre". Puppet theatre and Kasperl in a café, an inn or a small stage.
- **Ice skating and everything around it** (stated 2026-11-30): rinks, ice shows, winter ice events.
- **Concerts made for babies and toddlers** (stated 2026-11-30): families sit on the floor, children may move. Pianobabys, Babykonzert, Minikonzerte.
- **Reitsberger Hof, always** (#4): "this place always interests me". Close to home; a watched place (section 8).

## 3. Events: what the owner does not want

- **Anything religious.** Papierwerkstatt at the Diözesanmuseum Freising (#82), marked not interested: "religious events do not interest me at all". The owner also removed another workshop of the Diözesanmuseum (#78) and the ecumenical "Lebendiger Adventskalender" (#75). The line: church content (a church, a diocese, a nativity workshop, an oratorio, a service, carol singing) is out; folk customs that children take part in (lanterns, Lucia, St. Martin, Krampus runs) are not.
- **Formal concerts, even when listed "für alle".** Bach's Christmas Oratorio for children in the Herkulessaal (#63), marked "wrong age". A sit-down classical concert in a concert hall is not for 1 to 3 year olds, whatever the listing says. Concerts made for babies and toddlers are the exception (section 2).
- **Far for what it is.** Salto's Christmas circus in Straubing (#140, about 1.5 hours), marked "too far"; the Christmas tree decorating on the Steinplatte in Tyrol (#81, about 1 hour 40), removed. An ordinary event more than about an hour's drive from Vaterstetten is out, unless it is one of the strong likes in section 2.
- **Weaker evidence** (removed without a reason on 2026-12-13, so the reason is a guess; correct it when a judge miss shows otherwise):
  - big commercial shows in large venues: Cavalluna (#145) and LUMAGICA (#15) at the Showpalast, Kinderballett Nussknacker (#80, Alte Kongresshalle), Weihnachtsmann Junior (#148, Gasteig HP8);
  - exhibitions without something for the children to do: "Jetzt geht's rund" (#9, Museum Mensch und Natur), the KEKKO Christmas exhibition (#79);
  - sing-alongs and carol singing for a general audience: Sha la la Mitsing-Konzert (#77), Weihnachtssingen in the library (#74);
  - open afternoons of institutions and guided tours: the Kitarino daycare's Friday meetup (#76), the animal shelter tour (#73).

Not taste: "Lesung mit Linus und Momo" (#13) was marked for lack of details because the listing's link led to something else. That is a data problem for the scout.

## 4. Rules for the judge

The judge gives every new event one verdict, **keep** or **out**, with a one-sentence reason that names the rule.

Out:

1. Religious content or a church organiser (section 3).
2. A formal concert or classical performance for a general audience (section 3).
3. More than about an hour's drive from Vaterstetten, unless a keep rule below applies.
4. Weak rules from section 3: a big commercial show in a large venue, an exhibition with nothing for the children to do, a sing-along for a general audience, an institution's open afternoon or a guided tour. Say "weak rule" in the reason.

Keep, and these win over the out rules:

- anything at Reitsberger Hof;
- ice skating;
- a ride on a train, boat or plane;
- a gathering or small ritual where families do something together;
- a concert made for babies and toddlers;
- small local puppet theatre and Kasperl;
- a themed market or a Christmas market with something for children.

Everything else is **keep**. When unsure, keep: an extra event costs the owner a glance, a wrong "out" hides something they might have wanted. The judge does not repeat the scout's checks (age, area, still ahead); it judges taste only.

## 5. How the judge improves

1. The owner looks through **Judged out** now and then and presses **Interested** on anything the judge got wrong, and marks or removes what the judge should not have kept.
2. The **improve-judge** skill (`.claude/skills/improve-judge/`) compares the judge's verdicts with those marks, rule by rule, and reads the owner's new marks and notes. It corrects sections 2 to 4 and logs each change in section 11. Rules come from the owner's marks, not from guesses.
3. The judge then runs again (with `--all` after a rule change), so the events in the app are judged under the corrected rules.

Every event used as evidence is cited here as `#<id>` (its id in the app). The improve skill treats marks on events not cited yet as new evidence.

## 6. Places: seen in the ratings

Rated highest so far:

- **Animals up close**: Wildpark Poing, Tierpark Hellabrunn, Bergtierpark, SEA LIFE.
- **Hands-on places made for children**: Kindermuseum, Deutsches Museum with Kinderreich, Kinderkunsthaus.
- **Places to run, jump and climb indoors**: JUMP House, Kleine Sportgeister, WichtelWerk.
- **Water**: Therme Erding, water playground in Westpark.
- **Rides**: Bayern-Park, Skyline Park.
- **A farm café with something to do**: Hofis Erlebnispark (berry picking).

Counted as drawbacks in the comments:

- **Far away**, unless the place is special.
- **Has to be booked well ahead** or is always fully booked.
- **Expensive** for what it offers.
- **Minimum age the children have not reached** (noted, not a reason to drop it).

Rated lowest:

- Mountain regions, nature parks and alpine huts without a specific thing to do.
- Portals and accommodation.

## 7. Examples from the owner

Add entries here. A few words on *why* are the useful part.

| Place or event | Liked? | Why |
|---|---|---|
| [Lichterhäuschenfest](https://www.ijb.de/veranstaltungen/aktuelle-veranstaltungen/single/lichterhaeuschenfest-2026), Schloss Blutenburg, München (4 Dec 2026, 17:00, free, no registration) | Yes | Children and parents walk around the pond with home-made light houses and set them on the water. "Very sweet, non-political, a nice place to meet other people and do something together." |
| St. Martin lantern processions (around 11 November) | Yes | Same kind of event: children carry lanterns and take part in a shared ritual. |
| [Nikolaus steam train "Rund um München"](https://www.bayerisches-eisenbahnmuseum.de/index.php?option=com_jevents&task=icalrepeat.detail&evid=1312&Itemid=114&year=2026&month=12&day=05&title=stadtrundfahrten-muenchen&catids=17,18,19,80&lang=de), from München Ostbahnhof (5, 6, 12, 13 Dec 2026; about 10:00, 11:30, 13:30, 15:00; adults 25 €, children 15 €; tickets on the platform or on board) | Yes | A historic steam train that children can actually ride, about an hour around the city, and Nikolaus hands every child a small present on board. |
| [Babykonzert München](https://babykonzert.de/home/muenchen-2/), Kulturhaus Milbertshofen (Christmas concerts 6 Dec 2026, 11:00 sold out, extra concert 13:00; babies and children free, adults pay) | Yes | Classical music played for families with small children; people sit on the floor and listen. "A great place to connect." |
| [Reitsberger Hof (Landlust)](https://www.instagram.com/p/DgCSdXWsmkQ/), Baldhamer Str. 99, Vaterstetten | Yes, everything there | "Really close to my house." Whatever happens there is of interest. |
| [Münchner Eiszauber](https://www.muenchen.de/veranstaltungen/freizeit/weihnachtsmarkt-christkindlmarkt/muenchner-eiszauber), Karlsplatz (Stachus), München (13 Nov 2026 to 10 Jan 2027, daily 10:30-22:00, four time blocks, children to 11 years 6-10 €, from 12 years 8-14 €, skates and helmets for hire) | Yes, very much | "I just love ice skating and everything around it." |

## 8. Watched places

Places where **everything** that happens is of interest, so their own channels are checked regularly and every new event is reported, without filtering by type.

| Place | Why | Where it announces things |
|---|---|---|
| Reitsberger Hof (Landlust), Vaterstetten | Very close to home (added 2026-11-30) | Instagram `landlust_reitsberger_hof`, website zurlandlust.de |

## 9. Stated by the owner

- **Ice skating and everything around it** (added 2026-11-30): open-air rinks, seasonal ice events, skating halls. A strong favourite.
- **Close to home counts for a lot** (added 2026-11-30): a place in or right next to Vaterstetten is worth following closely, even when a single event there is small.

- **Concerts made for babies and toddlers** (added 2026-11-30): live classical music in a relaxed setting where families sit on the floor. Valued as a place to connect with other parents. These sell out fast, so they are worth reporting as soon as dates are announced, not shortly before. The same organiser runs "Minikonzerte" for toddler families, where children can dance and run around.

- **Small community rituals for children** (added 2026-11-30): events where children light lamps or lanterns, or do a simple ritual together. What makes them good: they are gentle, non-political, and a chance to meet other families and do something together. They are usually free, local and need no booking.
- **Rides on historic vehicles** (added 2026-11-30): a real steam train, or something similar, that children are allowed to ride. A small extra for the children, such as a present handed out on board, makes it better. Typical organisers are railway museums and heritage railway clubs, which run special trips on a few days a year.
- Search hint for the community rituals: these are tied to the calendar and are mostly announced by parishes, kindergartens, libraries, municipalities and local clubs, often only a few weeks ahead. Similar traditions that fit (confirmed by the owner on 2026-11-30): Lucia celebrations in December, Easter egg hunts and Easter fires, Maypole raising on 1 May, midsummer fires (Sonnwendfeuer, Johannisfeuer) in June.

## 10. Topic notes

Specific guidance per kind of activity, added as the owner gives it.

### Winter: skiing and sliding (added 2026-11-30)

- **Wanted**: places where the family can ski, sled or slide on their own. Free hills count just as much as lift-served slopes. Paying for a lift is fine.
- **Not wanted**: ski schools, courses and paid instructors. A ski school is not a reason to record a place, and courses are not proposed as events.
- A ski area that also has a school is still a place; what matters is the slope itself. Record whether it is free or needs a lift ticket, the lift price, and whether there is a beginners' or children's slope that can be used without booking a course.

### Summer: nature places and campsites (added 2026-11-30)

- **Wanted**: nature places to visit in summer, and **campsites** in particular. This is a large research area of its own.
- A campsite is a place even though it is somewhere to stay overnight.
- A specific nature spot (a campsite, a lake with a bathing area, a named trail) is a place. A whole region or nature park without a specific spot is still not (see section 2).

## 11. Judge misses and what changed

One line per correction, written by the improve-judge skill: the events (`#id`), what the judge said, what the owner did, and the rule that changed.

| Date | Event | Judge | Owner | Change |
|---|---|---|---|---|
