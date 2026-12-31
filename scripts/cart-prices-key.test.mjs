import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { excerptOf, fixturePath, noKeyError, publishableKeyFrom } from './cart-prices-key.mjs'
import { listingAnswer } from './cart-prices-db.mjs'

test('the publishable key is read from the fixture file, the same field the storefront launch reads', () => {
  assert.equal(fixturePath, '/tmp/c6-fixture.json')
  assert.deepEqual(publishableKeyFrom(JSON.stringify({ defaultKey: 'pk_test_1', storeId: 's' })), { ok: true, key: 'pk_test_1' })
  const fixtures = readFileSync(new URL('./c6-fixtures.mjs', import.meta.url), 'utf8')
  assert.ok(fixtures.includes('defaultKey:key.token'), 'the fixture saves the key under defaultKey')
  const launch = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.ok(launch.includes('MEDUSA_PUBLISHABLE_KEY="$(fact defaultKey)"'), 'the storefront launch reads defaultKey from the fixture')
})

test('a missing fixture file or a missing or empty key is a clear error, before any fetch', () => {
  assert.deepEqual(publishableKeyFrom(undefined), { ok: false, error: noKeyError })
  assert.deepEqual(publishableKeyFrom('not json'), { ok: false, error: noKeyError })
  assert.deepEqual(publishableKeyFrom(JSON.stringify({ storeId: 's' })), { ok: false, error: noKeyError })
  assert.deepEqual(publishableKeyFrom(JSON.stringify({ defaultKey: '  ' })), { ok: false, error: noKeyError })
  assert.match(noKeyError, /no publishable key in \/tmp\/c6-fixture\.json/)
})

test('the step reads the key from the fixture and never from the environment', () => {
  const step = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.equal(step.includes('MEDUSA_PUBLISHABLE_KEY'), false)
  assert.ok(step.includes('publishableKeyFrom(existsSync(fixturePath)'))
  assert.ok(step.includes("if (!key.ok) return key\n      const response = await fetch(`${backend}/store/products"), 'db-0 checks the key before the listing fetch')
  assert.ok(step.includes("if (step === 'tax-1' || step === 'tax-2') {\n      const key = keyOf()\n      if (!key.ok) return key"), 'the tax passes check the key too')
  assert.ok(step.includes("'x-publishable-api-key': key.key"), 'the guest cart uses the same key')
})

test('the body excerpt is the store message, capped at 200 characters, with whitespace collapsed', () => {
  assert.equal(excerptOf('  {"message":  "bad\n key"}  '), '{"message": "bad key"}')
  assert.equal(excerptOf('x'.repeat(500)).length, 200)
  assert.equal(excerptOf(undefined), '')
})

test('a non-200 listing says why: the status and the store message excerpt', () => {
  assert.deepEqual(listingAnswer(400, null, 'Invalid publishable key'),
    { ok: false, error: 'store listing answered 400: Invalid publishable key', status: 400 })
  assert.deepEqual(listingAnswer(500, null), { ok: false, error: 'store listing answered 500', status: 500 })
})

import { operatorEmailFor, operatorSteps } from './cart-prices-key.mjs'

test('no two steps share an operator email, and the emails are synthetic', () => {
  const emails = operatorSteps.map(operatorEmailFor)
  assert.equal(new Set(emails).size, operatorSteps.length)
  for (const email of emails) assert.match(email, /@example\.test$/)
  assert.equal(operatorEmailFor('tax-1'), 'cart-prices-tax-1-operator@example.test')
  assert.throws(() => operatorEmailFor('db-0'), /has no operator/)
})

test('the step creates its operator with its own email and soft-deletes every operator it made in cleanup', () => {
  const step = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.ok(step.includes('createOperator(db, backend, operatorEmailFor(step)'))
  assert.equal(step.includes("operatorEmail = 'cart-prices-operator"), false, 'the single shared email is gone')
  assert.ok(step.includes("update invite set deleted_at = now() where email = any($1::text[])"))
  assert.ok(step.includes("update \"user\" set deleted_at = now() where email = any($1::text[])"))
  assert.ok(step.includes("ok: verdict.ok && operatorsLeft.length === 0"))
  assert.equal(/delete from/i.test(step), false, 'no hard delete')
})
