// MILESTONE B1 (Q): the DB case list covers the required proof. Offline: a list check only.
//   node --test scripts/address-book-db-cases.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addressBookDbCases } from './address-book-db-cases.mjs'

const ids = addressBookDbCases.map(item => item.id)

test('the case list covers isolation, tamper, expiry, replay, the 11th address and the default invariants', () => {
  for (const id of ['isolation-read', 'isolation-write', 'tampered', 'expired', 'replay', 'cap-11th', 'default-one', 'default-delete-refused', 'profile-cleared-two', 'list-over-cap']) {
    assert.ok(ids.includes(id), `missing ${id}`)
  }
})

test('every case has a unique id and a statement', () => {
  assert.equal(new Set(ids).size, ids.length)
  for (const item of addressBookDbCases) assert.ok(item.statement.length > 20, item.id)
})
