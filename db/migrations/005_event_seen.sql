-- Release E: a "new" mark on events. An event is new until the owner has
-- opened it; "seenAt" is the day that happened, and empty means new.
-- Rollback: ALTER TABLE events DROP COLUMN "seenAt"; then delete version 005
-- from schema_migrations.

ALTER TABLE events ADD COLUMN "seenAt" TEXT;

-- Everything that is already there has been seen.
UPDATE events
   SET "seenAt" = COALESCE(NULLIF("createdAt", ''), to_char(now() AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD'));
