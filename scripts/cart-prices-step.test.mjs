// B2-Q: structure of the in-worker CLI entry (scripts/cart-prices-step.mjs). Offline: reads the source; runs nothing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')

test('the entry has every DB and Admin step, and the browser steps are not in it', () => {
  for (const step of ['db-0', 'db-1', 'db-1b', 'db-2', 'tax-1', 'tax-2', 'cleanup']) assert.ok(source.includes(`'${step}'`) || source.includes(`step === '${step}'`), step)
  assert.equal(/browser-/.test(source.slice(source.indexOf('async function main'))), false, 'browsers run in the spec, not here')
})

test('the DB connection is the one the profile DB tests use, and the operator comes from createOperator', () => {
  assert.ok(source.includes("import { backend, connect } from './c6-fixtures.mjs'"))
  assert.ok(source.includes("import { createOperator } from './native-admin-test-helper.mjs'"))
})

test('the operator token is held in memory: no state, marks, restore or log line carries it', () => {
  assert.equal(/writeSecret\([^)]*token/.test(source), false)
  assert.equal(/console\.log\([^)]*token/.test(source), false)
  assert.equal(/JSON\.stringify\([^)]*token/.test(source), false)
  assert.ok(source.includes('Held in memory only'))
})

test('state, marks and restore files are written mode 0600, and the entry prints one JSON result line', () => {
  assert.ok(source.includes("{ mode: 0o600 }"))
  assert.equal(source.split('console.log(JSON.stringify(').length - 1, 2, 'one line on success, one on error')
})

test('cleanup deletes only the guest carts the tax passes created, and verifies them', () => {
  assert.ok(source.includes('update cart set deleted_at = now() where id = any($1::text[])'))
  assert.equal(/delete from/i.test(source), false, 'no hard delete')
  assert.ok(source.includes('verifyCleanup(created, remaining)'))
})

test('the state key check runs before the state is written', () => {
  assert.ok(source.indexOf('stateFileError(full)') < source.indexOf('writeSecret(statePath, full)'))
})
