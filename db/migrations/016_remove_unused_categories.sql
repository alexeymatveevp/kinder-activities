-- Release O: the owner dropped "Ферма", "Спорт" and every category that had no
-- places left, on 2026-12-30. Places still in them, removed ones included, go
-- to "Другое"; zoos and climbing parks to "Аттракционы", where the owner had
-- already put them. "lastUpdated" stays, because the places themselves did not
-- change. Safe to run more than once.
-- Rollback: the merged categories cannot be told apart again; restore a backup
-- made before it. Then delete version 016 from schema_migrations.

UPDATE places
   SET "category" = names.new
  FROM (VALUES
    ('Ферма',        'Другое'),
    ('Спорт',        'Другое'),
    ('Кафе',         'Другое'),
    ('Еда',          'Другое'),
    ('Зоопарк',      'Аттракционы'),
    ('Скалолазание', 'Аттракционы')
  ) AS names(old, new)
 WHERE places."category" = names.old;
