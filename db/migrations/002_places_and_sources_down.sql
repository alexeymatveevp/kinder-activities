-- Rollback of 002_places_and_sources.sql. Run by hand, with the API and the
-- bot stopped, then check out the Release A code:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/migrations/002_places_and_sources_down.sql
-- Sources added after the migration come back as rows with category
-- 'aggregator'; a place linked from a source loses that link.

DROP INDEX IF EXISTS places_maps_only_key;

-- Map-only places get their link back as the url.
UPDATE places SET "url" = "googleMapsLink" WHERE "url" IS NULL AND "googleMapsLink" IS NOT NULL;
DELETE FROM places WHERE "url" IS NULL;

INSERT INTO places ("url", "shortName", "category", "userRating", "userComment", "status", "rejectedAt", "createdAt", "lastUpdated")
SELECT "url", "name", 'aggregator', "userRating", "userComment", "status", "rejectedAt", "createdAt", "lastUpdated"
  FROM sources
 WHERE NOT EXISTS (SELECT 1 FROM places p WHERE url_key(p."url") = url_key(sources."url"));
DROP TABLE sources;

ALTER TABLE places DROP CONSTRAINT places_pkey;
ALTER TABLE places ALTER COLUMN "url" SET NOT NULL;
ALTER TABLE places ADD CONSTRAINT activities_pkey PRIMARY KEY ("url");
CREATE UNIQUE INDEX activities_id_key ON places ("id");
ALTER INDEX places_url_key RENAME TO activities_url_key;
ALTER TABLE places RENAME CONSTRAINT places_status_check TO activities_status_check;
ALTER TABLE places RENAME TO activities;

DELETE FROM schema_migrations WHERE "version" >= '002';
