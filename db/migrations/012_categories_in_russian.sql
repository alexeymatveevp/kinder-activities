-- Release K: the categories of places are stored in Russian, as the owner
-- reads them, instead of in English codes. The icons and colours are in
-- src/categories.js; the analyser picks from the same names
-- (server/llm_service.py). Only the names change: no categories are merged, and
-- "lastUpdated" stays, because the places themselves did not change. A category
-- that is not in this list is left as it is. Safe to run more than once.
-- Rollback: the same UPDATE with the two columns of the list swapped; then
-- delete version 012 from schema_migrations.

UPDATE places
   SET "category" = names.ru
  FROM (VALUES
    ('museum',     'Музей'),
    ('theater',    'Театр'),
    ('education',  'Обучение'),
    ('basteln',    'Творчество'),
    ('playground', 'Площадка'),
    ('indoor',     'В помещении'),
    ('outdoor',    'На природе'),
    ('park',       'Парк'),
    ('zoo',        'Зоопарк'),
    ('farm',       'Ферма'),
    ('swimming',   'Плавание'),
    ('sports',     'Спорт'),
    ('climbing',   'Скалолазание'),
    ('winter',     'Зима'),
    ('festival',   'Фестиваль'),
    ('cafe',       'Кафе'),
    ('essen',      'Еда'),
    ('other',      'Другое')
  ) AS names(en, ru)
 WHERE places."category" = names.en;
