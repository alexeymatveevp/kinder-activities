-- Release I: the owner can mark an event as "interested", the opposite of
-- "not interested" (migration 008). An interested event stays in the list; the
-- flag, with an optional note in "userComment", records what the owner likes,
-- to learn their taste for events. Marking an event as not interested clears
-- it, and so does the owner changing their mind.
-- Rollback: ALTER TABLE events DROP COLUMN "interested"; then delete
-- version 010 from schema_migrations.

ALTER TABLE events ADD COLUMN "interested" BOOLEAN NOT NULL DEFAULT FALSE;
