-- Rollback of 004_links.sql. Run by hand, with the API stopped, then check
-- out the code from before Release D:
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f db/migrations/004_links_down.sql
-- Every useful link comes back as a source, unless a source with the same
-- URL exists already.

INSERT INTO sources ("url", "name", "userRating", "userComment", "status", "rejectedAt", "createdAt", "lastUpdated")
SELECT "url", "name", "userRating", "userComment", "status", "rejectedAt", "createdAt", "lastUpdated"
  FROM links
 WHERE NOT EXISTS (SELECT 1 FROM sources s WHERE url_key(s."url") = url_key(links."url"));
DROP TABLE links;

DELETE FROM schema_migrations WHERE "version" >= '004';
