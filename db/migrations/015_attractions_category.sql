-- Release N: "Парк" becomes "Аттракционы", chosen by the owner on 2026-12-30,
-- to tell amusement parks and other commercial attractions from "Природа":
-- nature and what is offered outdoors in it (horse riding, summer toboggan
-- runs). By that rule the Blomberg summer toboggan run moves to "Природа" and
-- Jochen Schweizer Arena (indoor skydiving, surfing) from "Спорт" to "Аттракционы".
-- "lastUpdated" stays, because the places themselves did not change.
-- Safe to run more than once.
-- Rollback: the same UPDATEs with old and new swapped; then delete version 015
-- from schema_migrations.

UPDATE places
   SET "category" = 'Природа'
 WHERE "shortName" = 'Blomberg Toboggan Run'
   AND "category" = 'Парк';

UPDATE places
   SET "category" = names.new
  FROM (VALUES
    ('Парк', 'Аттракционы')
  ) AS names(old, new)
 WHERE places."category" = names.old;

UPDATE places
   SET "category" = 'Аттракционы'
 WHERE "shortName" = 'Jochen Schweizer Arena'
   AND "category" = 'Спорт';
