import test from 'node:test'
import assert from 'node:assert/strict'
import { JUST_OPENED_MS, canReload } from './reloadOnUpdate.js'

test('a new version reloads a page just opened, or one in the background', () => {
  assert.equal(canReload({ busy: false, visible: true, shownForMs: JUST_OPENED_MS }), true)
  assert.equal(canReload({ busy: false, visible: true, shownForMs: JUST_OPENED_MS + 1 }), false)
  assert.equal(canReload({ busy: false, visible: false, shownForMs: JUST_OPENED_MS + 1 }), true)
})

test('never while something is being typed or a dialog is open', () => {
  assert.equal(canReload({ busy: true, visible: true, shownForMs: 0 }), false)
  assert.equal(canReload({ busy: true, visible: false, shownForMs: 0 }), false)
})
