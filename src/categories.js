// The categories of places. The name is what the database stores (see
// migrations 012 and 013); the analyser picks from the same names, see CATEGORIES in
// server/llm_service.py. `style` is the CSS class category-<style> in App.css.
// Tested in categories.test.js.
const CATEGORIES = {
  'Музеи': { icon: '🏛️', style: 'museum' },
  'Представления': { icon: '🎭', style: 'theater' },
  'Обучение': { icon: '📚', style: 'education' },
  'Творчество': { icon: '🎨', style: 'crafts' },
  'Игровые': { icon: '🛝', style: 'playground' },
  'Природа': { icon: '🌲', style: 'outdoor' },
  'Парк': { icon: '🌳', style: 'park' },
  'Зоопарк': { icon: '🦁', style: 'zoo' },
  'Ферма': { icon: '🐄', style: 'farm' },
  'Плавание': { icon: '🏊', style: 'swimming' },
  'Спорт': { icon: '⚽', style: 'sports' },
  'Скалолазание': { icon: '🧗', style: 'climbing' },
  'Зима': { icon: '⛷️', style: 'winter' },
  'Кафе': { icon: '☕', style: 'cafe' },
  'Еда': { icon: '🍽️', style: 'food' },
  'Другое': { icon: '✨', style: 'other' },
}

// A place without a category counts as this one.
export const OTHER = 'Другое'

// Offered for every place, next to any the owner has added.
export const DEFAULT_CATEGORIES = Object.keys(CATEGORIES)

export const categoryLabel = (category) =>
  `${CATEGORIES[category || OTHER]?.icon ?? '🏷️'} ${category || OTHER}`

export const categoryStyle = (category) => CATEGORIES[category || OTHER]?.style ?? 'other'

// Alphabetical, "Другое" at the end.
export function compareCategories(a, b) {
  if (a === b) return 0
  if (a === OTHER) return 1
  if (b === OTHER) return -1
  return a.localeCompare(b, 'ru')
}

// What the owner typed as a new category, as it is stored: with a capital, and
// the same as an existing one that differs only in letter case.
export function categoryFromInput(text, existing = DEFAULT_CATEGORIES) {
  const typed = text.trim().replace(/\s+/g, ' ')
  if (!typed) return ''
  const same = existing.find(name => name.toLowerCase() === typed.toLowerCase())
  return same ?? typed[0].toUpperCase() + typed.slice(1)
}
