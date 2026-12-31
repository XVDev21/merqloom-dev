// MILESTONE B1-Q2 (Q): offline structure of the address and saved DB files and of the runner wiring. The DB cases themselves
// need the dx-a worker; this checks what they must cover and that they read the rows back.
//   node --test scripts/b1-q2-db-structure.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
const read = name => readFileSync(path.join(dir, name), 'utf8')
const address = read('address-book-route-db.test.mjs')
const saved = read('saved-route-db.test.mjs')
const runner = read('dx-a-runner.mjs')
const profileRunner = read('account-profile-db-runner.mjs')

test('the address DB file covers the required cases by name', () => {
  for (const name of ['isolation: B cannot edit', 'tampered', 'expired and over-window', 'replay', 'the 11th address is refused',
    'default invariants', 'profile-marker', 'list-over-cap', 'profile-cleared-two']) {
    assert.ok(address.includes(name), `missing case: ${name}`)
  }
})

test('the saved DB file covers the required cases by name', () => {
  for (const name of ['isolation: B removing a handle only A saved', 'tampered', 'expired and over-window', 'replay', 'merge is idempotent',
    'other metadata keys survive', '50 long handles', 'batch over 50 is refused']) {
    assert.ok(saved.includes(name), `missing case: ${name}`)
  }
})

test('every DB file reads the rows back natively (not only the route answer)', () => {
  assert.ok(address.includes('from customer_address') && address.includes('const rows = async'), 'address rows are read from the DB')
  assert.ok(saved.includes('select metadata from customer where id'), 'saved metadata is read from the DB')
})

test('the proof flags are set only on the disposable backend, only in the profile run', () => {
  assert.ok(runner.includes("'-e', 'MERQLOOM_ADDRESS_BOOK_PROOF=yes', '-e', 'MERQLOOM_SAVED_ITEMS_PROOF=yes'"), 'the flags are passed to the worker step')
  assert.ok(runner.includes('stepEnv = profile ? [') && runner.includes("const step = (...args) => stream(['exec', ...stepEnv, worker"), 'the flags are conditional on the profile run and reach only the step')
  assert.ok(runner.includes("await step(supplier ? 'supplier-db' : redirect ? 'supplier-redirect-stack' : 'stack')"), 'the stack dispatch line is unchanged for every other mode')
  assert.equal(/export\s+MERQLOOM_(ADDRESS_BOOK|SAVED_ITEMS)_PROOF/.test(runner), false, 'the flags are not exported into the shell environment')
})

test('the guards are unchanged: the worker, database name, marker and lock checks are still in the runner', () => {
  assert.ok(profileRunner.includes('const WORKER'), 'worker name check')
  assert.ok(profileRunner.includes('c1_buyer_binding_') && profileRunner.includes('merqloom.c1_buyer_binding'), 'database name and marker checks')
  assert.ok(profileRunner.includes("mkdirSync") || profileRunner.includes('acquireLock'), 'the heavy lock is still taken')
})
