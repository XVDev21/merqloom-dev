// DX-LIGHT visual QA, offline: the surface inventory the gallery is built from. Lane Q. Reads the repository only.
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { routes } from './dx-light-inventory.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

test('the inventory finds the public, store, access and merchant surfaces the gallery must cover', () => {
  const found = routes(root)
  for (const expected of ['/', '/roadmap', '/help/[[...topic]]', '/start', '/store', '/store/cart', '/store/account', '/store/account/orders', '/sign-in', '/store/[handle]']) {
    assert.ok(found.includes(expected), `${expected} is in the inventory`)
  }
})

test('route groups are not part of the URL, so no inventory path carries a group name', () => {
  for (const found of routes(root)) {
    assert.equal(/\([^)]*\)/.test(found), false, `${found} has no route group`)
  }
})

test('the inventory is sorted and has no duplicates, so the gallery order is stable', () => {
  const found = routes(root)
  assert.deepEqual(found, [...new Set(found)].sort())
})
