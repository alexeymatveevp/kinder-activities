-- Release F: an event remembers every source page it was found on, not just
-- one. "sourceUrls" replaces "sourceUrl"; the first entry is the listing with
-- the most detail. "url" stays the organiser's own page.
-- Rollback: add "sourceUrl" TEXT again, fill it with "sourceUrls"[1], drop
-- "sourceUrls", then delete version 006 from schema_migrations.

ALTER TABLE events ADD COLUMN "sourceUrls" TEXT[];

UPDATE events
   SET "sourceUrls" = ARRAY["sourceUrl"]
 WHERE "sourceUrl" IS NOT NULL AND "sourceUrl" <> '';

ALTER TABLE events DROP COLUMN "sourceUrl";
