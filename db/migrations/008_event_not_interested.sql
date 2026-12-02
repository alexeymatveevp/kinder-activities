-- Release H: the owner can mark an event as "not interested". The event is
-- removed (status 'rejected') like any other removed event, and "notInterested"
-- records that it was removed for lack of interest, not because it was a
-- mistake or is over. The flag is kept to learn the owner's taste for events.
-- Restoring an event clears it.
-- Rollback: ALTER TABLE events DROP COLUMN "notInterested"; then delete
-- version 008 from schema_migrations.

ALTER TABLE events ADD COLUMN "notInterested" BOOLEAN NOT NULL DEFAULT FALSE;
