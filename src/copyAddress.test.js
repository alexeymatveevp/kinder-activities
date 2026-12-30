import test from 'node:test'
import assert from 'node:assert/strict'
import { addressToCopy } from './copyAddress.js'

test('the address is copied when the place has one', () => {
  assert.equal(addressToCopy({ address: ' Gewerbering 10, 85659 Forstern ', shortName: 'Peppino' }), 'Gewerbering 10, 85659 Forstern')
})

test('a place without an address gives its name', () => {
  assert.equal(addressToCopy({ shortName: 'Moorpfad' }), 'Moorpfad')
  assert.equal(addressToCopy({ address: '  ', shortName: 'Moorpfad' }), 'Moorpfad')
  assert.equal(addressToCopy({ address: null, shortName: 'Moorpfad' }), 'Moorpfad')
})

test('nothing to copy gives an empty text', () => {
  assert.equal(addressToCopy({}), '')
})
