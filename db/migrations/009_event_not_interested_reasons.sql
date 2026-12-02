-- Release I: why the owner is not interested in an event. "notInterestedReasons"
-- holds the ids of the quick-pick reasons (see src/notInterestedReasons.js);
-- empty means no reason was given. A free-text note goes in "userComment".
-- Restoring an event clears the reasons along with "notInterested".
-- Rollback: ALTER TABLE events DROP COLUMN "notInterestedReasons"; then delete
-- version 009 from schema_migrations.

ALTER TABLE events ADD COLUMN "notInterestedReasons" TEXT[];
