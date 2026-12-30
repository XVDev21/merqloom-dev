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

import { matrix } from './dx-light-matrix.mjs'

test('the matrix is five widths by three themes, plus 200% text at two widths and a reduced-motion pass', () => {
  const cases = matrix()
  const grid = cases.filter(item => item.kind === 'grid')
  assert.equal(grid.length, 15, 'five widths times three themes')
  assert.deepEqual([...new Set(grid.map(item => item.width))].sort((a, b) => a - b), [320, 390, 768, 1280, 1440])
  assert.deepEqual([...new Set(grid.map(item => item.theme))].sort(), ['dark', 'light', 'system'])
  const text = cases.filter(item => item.kind === 'text200').map(item => item.width).sort((a, b) => a - b)
  assert.deepEqual(text, [320, 1280], '200% text at 320 and 1280')
  assert.equal(cases.filter(item => item.kind === 'reduced-motion').length, 1, 'one reduced-motion pass')
})

test('no case repeats, so each screenshot in the gallery is a distinct state', () => {
  const keys = matrix().map(item => `${item.kind}|${item.width}|${item.theme ?? ''}`)
  assert.equal(new Set(keys).size, keys.length)
})

test('the header is also rendered at 850, 1000 and 1100 px, where the navigation wraps once the icons are in', () => {
  const header = matrix().filter(item => item.kind === 'header').map(item => item.width).sort((a, b) => a - b)
  assert.deepEqual(header, [850, 1000, 1100])
})
