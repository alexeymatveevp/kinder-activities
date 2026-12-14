-- Release J: the judge's verdict on an event. After a scout run, the judge
-- (.claude/skills/judge-events) reads each new event against TASTE.md and
-- records "keep" or "out", with a one-sentence reason and the day. An event
-- judged out is not removed: the app hides it from the lists and shows it
-- under the "Judged out" filter, where the owner can mark it interested to
-- show the judge was wrong. NULL means not judged yet.
-- Rollback: ALTER TABLE events DROP COLUMN "judgeVerdict", DROP COLUMN
-- "judgeReason", DROP COLUMN "judgedAt"; then delete version 011 from
-- schema_migrations.

ALTER TABLE events
  ADD COLUMN "judgeVerdict" TEXT CHECK ("judgeVerdict" IN ('keep', 'out')),
  ADD COLUMN "judgeReason" TEXT,
  ADD COLUMN "judgedAt" TEXT;
