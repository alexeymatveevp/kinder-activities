-- Release G: the owner can mark a place as already visited. Visited places
-- are hidden from the Places list unless the "Visited" filter is on. The flag
-- is the owner's: the analyser never writes it.
-- Rollback: ALTER TABLE places DROP COLUMN "visited", then delete version 007
-- from schema_migrations.

ALTER TABLE places ADD COLUMN "visited" BOOLEAN NOT NULL DEFAULT FALSE;
