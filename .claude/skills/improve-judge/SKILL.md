---
name: improve-judge
description: Improve the Kinder Activities judge from the owner's own marks. Reads every event in the app with the owner's Interested and Not interested marks, reasons, notes and removals, and compares them with the judge's verdicts; then corrects the taste rules in TASTE.md (and, when the judge itself misreads them, the judge skill), so the next judge run gets those cases right. Use this whenever the owner asks to improve, tune, train, correct or teach the judge, to learn from their marks or the judge's mistakes ("false positives", "it hid things I like"), to update their taste, and before a scout-and-judge run.
---

# Improve the judge

The judge (`judge-events`) marks events that do not fit [TASTE.md](../../../TASTE.md) as **judged out**. The owner corrects it in the app: **Interested** on a judged-out event says the judge was wrong to hide it; **Not interested** or **Remove** on an event the judge kept says it should have gone. Their other marks and notes say more about their taste.

This skill turns that evidence into better rules. It changes **TASTE.md**, mostly sections 2 to 4 and the log in section 11, and the judge skill only when the judge misapplies rules that are right. It writes nothing to the app.

## The cycle

The owner runs this from time to time, together with the scout:

1. **improve-judge** (this skill): learn from the marks made since the last time.
2. **scout-events**: add new events.
3. **judge-events**: judge the new events with the improved rules. After a rule change, judge with `--all`, so events already in the app are judged again under the new rules.

## Steps

1. **API address**: the live one, from `deploy/SERVER.local.md` (not in git). Only the live app holds the owner's marks, and the `#<id>` citations in TASTE.md are live ids; the dev database has other ids and test data, so evidence from it must not go into TASTE.md. The script only reads. Pick a scratch folder.
2. **Gather the evidence**:

   ```bash
   python3 .claude/skills/improve-judge/scripts/gather_evidence.py --api <api> --taste TASTE.md --out <scratch>/evidence.json
   ```

   It prints the judge's record (right, wrong, not known yet), the same per rule, every miss, and the owner's marks that TASTE.md does not cite yet. The JSON has the full rows: title, place, dates, description, the judge's reason, the owner's reasons and note.
3. **Read** TASTE.md in full and `.claude/skills/judge-events/SKILL.md`.
4. **Analyse.** Work through the evidence in this order:
   - **Misses, grouped by the rule the judge cited.** Two or more misses on the same rule are a pattern; one is a hint. Ask for each group: is the rule wrong, too broad, or missing an exception? Example: three Kasperl shows in Munich judged out as "Rule 3: far" means the judge measured the distance wrongly or the rule needs a clearer threshold.
   - **Events the judge let through that the owner did not want.** Look for what they share (a venue, an organiser, a kind of programme, a time of day, a price) that no out rule names yet.
   - **New owner marks** not cited in TASTE.md. A note is strong evidence: it says why. A reason button is medium. A removal without a reason is weak; it counts only as part of a pattern.
   - The **per-rule record**: a rule with many "right" and no "wrong" is working; leave it.
5. **Change TASTE.md.** Keep the file's shape:
   - Sections 2 and 3 hold *what the owner likes and does not want*, with the evidence. Section 4 holds *the rules the judge applies*. A change in 4 should follow from something in 2 or 3.
   - **Cite every event you use as `#<id>`**, with a few words and, for a note, the owner's words in English. The script uses these ids to know what is new next time.
   - Correct narrowly. One miss: add an exception or sharpen the wording ("formal concerts in a concert hall, not concerts in a café"). A pattern of misses: change or drop the rule. A weak rule (section 3, "weaker evidence") that causes a miss: drop it or narrow it at once.
   - A rule taken from the owner's own words is changed only on the owner's evidence. If marks seem to contradict something they said, ask them instead of overriding it.
   - Do not invent taste. Every rule needs an owner's mark, note or statement behind it. Patterns from a single source or venue may be data problems (a wrong link, a wrong age), not taste: say so rather than making a rule.
   - Add one line per change to section 11: the date, the events (`#id`), what the judge said, what the owner did, and what changed.
6. **Change the judge skill** only if the rules were right and the judge applied them wrongly (it ignored a keep rule, guessed a distance, judged age). Make the instruction clearer; do not move taste into the skill.
7. **Tell the owner**, in a few lines: the judge's record since the last run (right, wrong, not known), each rule you changed and the events behind it, anything you left alone and why, and questions where the evidence was unclear. The changes are in the working tree; committing them is the owner's call.
8. **Next**: offer to run the judge with `--all` so the events in the app are judged again under the new rules, or to run the scout and then the judge.

## Notes

- Evidence lives only as long as the events: housekeeping deletes an event the day after it ends unless the owner marked it. A judged-out event the owner never marked disappears with no trace, which is fine: it was not a miss.
- Places have ratings and notes too (sections 6 to 9 of TASTE.md). They are not the judge's concern, but if the owner asks, the same approach applies to them.
