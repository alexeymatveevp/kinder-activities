-- Release L: fewer categories of places, chosen by the owner on 2026-12-30.
-- Indoor play areas and playgrounds become one category, and so do theatre and
-- festivals; museums and nature get a clearer name. Single places that belonged
-- elsewhere (a zoo under "На природе") were moved on the live database before
-- this ran. "lastUpdated" stays, because the places themselves did not change.
-- Safe to run more than once.
-- Rollback: merged categories cannot be told apart again; restore a backup made
-- before it. Then delete version 013 from schema_migrations.

UPDATE places
   SET "category" = names.new
  FROM (VALUES
    ('В помещении', 'Игровые'),
    ('Площадка',    'Игровые'),
    ('На природе',  'Природа'),
    ('Музей',       'Музеи'),
    ('Театр',       'Представления'),
    ('Фестиваль',   'Представления')
  ) AS names(old, new)
 WHERE places."category" = names.old;
