-- Release M: one category "Занятия" for learning, crafts, dance and clubs,
-- chosen by the owner on 2026-12-30. It takes over "Обучение" and "Творчество",
-- and TANZKIND (music and dance courses), which was under "Спорт".
-- "lastUpdated" stays, because the places themselves did not change.
-- Safe to run more than once.
-- Rollback: the merged categories cannot be told apart again; restore a backup
-- made before it. Then delete version 014 from schema_migrations.

UPDATE places
   SET "category" = names.new
  FROM (VALUES
    ('Обучение',   'Занятия'),
    ('Творчество', 'Занятия')
  ) AS names(old, new)
 WHERE places."category" = names.old;

UPDATE places
   SET "category" = 'Занятия'
 WHERE "shortName" = 'TANZKIND'
   AND "category" = 'Спорт';
