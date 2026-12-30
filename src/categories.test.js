import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  DEFAULT_CATEGORIES, categoryFromInput, categoryLabel, categoryStyle, compareCategories,
} from './categories.js'

test('a category is shown with its icon, none as "Другое"', () => {
  assert.equal(categoryLabel('Музеи'), '🏛️ Музеи')
  assert.equal(categoryLabel(null), '✨ Другое')
  assert.equal(categoryLabel('Лабиринт'), '🏷️ Лабиринт')
  assert.equal(categoryStyle('Музеи'), 'museum')
  assert.equal(categoryStyle('Лабиринт'), 'other')
})

test('categories go by name, "Другое" last', () => {
  assert.deepEqual(['Представления', 'Другое', 'Музеи', 'Зоопарк'].sort(compareCategories),
    ['Зоопарк', 'Музеи', 'Представления', 'Другое'])
})

test('a typed category does not double an existing one', () => {
  assert.equal(categoryFromInput(' музеи '), 'Музеи')
  assert.equal(categoryFromInput('мини  гольф'), 'Мини гольф')
  assert.equal(categoryFromInput('мини гольф', ['Мини гольф']), 'Мини гольф')
  assert.equal(categoryFromInput('  '), '')
})

test('the migrations and the analyser use the same names', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const pairs = (file) => new Map(
    [...read(`../db/migrations/${file}`).matchAll(/\('([^']+)',\s+'([^']+)'\)/g)].map(m => [m[1], m[2]]))
  const merges = ['013_merge_categories.sql', '014_classes_category.sql', '015_attractions_category.sql',
    '016_remove_unused_categories.sql'].map(pairs)
  const sql = new Set([...pairs('012_categories_in_russian.sql').values()].map(
    name => merges.reduce((current, merged) => merged.get(current) ?? current, name)))
  const python = [...read('../server/llm_service.py').match(/^CATEGORIES = \{([\s\S]*?)^\}/m)[1].matchAll(/^ +"([^"]+)":/gm)]
  const names = [...DEFAULT_CATEGORIES].sort()
  assert.deepEqual([...sql].sort(), names)
  assert.deepEqual(python.map(m => m[1]).sort(), names)
})
