---
name: judge-events
description: Judge the new events in the Kinder Activities app against the owner's taste (TASTE.md) and mark the ones that do not fit as "judged out", without removing them. Runs after the scout. Use this whenever the owner asks to judge, filter or sort events by taste, to apply their taste to new events, to re-judge after TASTE.md changed, or to look at what the judge got wrong, and offer it after every scout run.
---

# Judge events

The scout adds every event for children it finds. The judge then reads the events that have no verdict yet against [TASTE.md](../../../TASTE.md) and gives each one **keep** or **out**, with a one-sentence reason.

An event judged **out** is not removed. The app hides it from its lists and the calendar and shows it under the **Отсеянные** (judged out) filter on the Events page. When the owner presses **Interested** on one of them, that is a judge miss: the event comes back into the lists, and the next judge run uses it to correct TASTE.md.

Verdicts touch only the judge's own columns (`judgeVerdict`, `judgeReason`, `judgedAt`), never the owner's marks. Writing them to the live app follows rule 13 in AGENTS.md.

## Steps

1. **API address**: the live one is in `deploy/SERVER.local.md` (not in git); the dev one is `http://localhost:3002/api`. Use the live one unless the owner says otherwise. Pick a scratch folder.
2. **Prepare**:

   ```bash
   python3 .claude/skills/judge-events/scripts/judge_events.py prepare --api <api> --out <scratch>/to_judge.json
   ```

   It writes the events to judge: active, not over, not a place's season, not marked by the owner, and without a verdict. Add `--all` to judge every upcoming event again (after TASTE.md changed). It also prints the **judge misses** so far.
3. **Misses first.** If misses are listed, the rules should be corrected before judging, or this run repeats the same mistakes. That is the `improve-judge` skill: run it first (or tell the owner, if they asked for the judge alone), then prepare again.
4. **Judge.** Read TASTE.md sections 2 to 4, then go through `to_judge.json`. For every event write one verdict to `<scratch>/verdicts.json`:

   ```json
   {"verdicts": [
     {"id": 101, "verdict": "out", "reason": "Rule 1: a nativity workshop at the Diözesanmuseum."},
     {"id": 102, "verdict": "keep", "reason": "Keep: Kasperl theatre in a café."}
   ]}
   ```

   - Apply section 4 as written. The keep rules win over the out rules. When no rule applies, or you are unsure, **keep**.
   - The reason names the rule ("Rule 3: Straubing is about 1.5 hours away") in one English sentence. The owner reads it in the app next to the event.
   - Judge taste only. Age, area and dates were the scout's job; do not drop an event again for them.
   - With a hundred events, write the file with a small script of your own that holds your decisions, rather than by hand.
5. **Publish**:

   ```bash
   python3 .claude/skills/judge-events/scripts/judge_events.py publish <scratch>/to_judge.json <scratch>/verdicts.json --api <api> --report docs/scout/judge-<day>.local.md
   ```

   It refuses a verdict file that misses an event or has an "out" without a reason. Add `--dry-run` to see the result without writing to the app.
6. **Tell the owner** in a few lines: how many were judged, kept and out, the rules that removed the most, any change you made to TASTE.md, and where the report is. Remind them that the **Отсеянные** (judged out) filter is where to press Interested on a wrong call.

## Notes

- The judge never removes, rates or marks an event; those are the owner's.
- A new rule needs evidence from the owner (a mark, a note, a removal, or something they said). Do not invent taste.
- Housekeeping deletes an event the day after it ends unless the owner marked it, so a miss the owner marked stays as evidence and an unmarked "out" disappears with its event.
