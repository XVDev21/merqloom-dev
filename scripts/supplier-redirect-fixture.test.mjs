// SUPPLIER-REDIRECT (Q, Milestone A): the synthetic supplier buyer, offline. Fetch and file writes are injected: no backend is started.
//   node --test scripts/supplier-redirect-fixture.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { supplierBuyer, statePath, handle } from './supplier-redirect-fixture.mjs'

const key = 'pk_0123456789abcdef'
const reader = () => JSON.stringify({ publishableKey: key })

function fakeBackend(answers = {}) {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) })
    const status = answers[url] ?? 200
    return { status, json: async () => ({ token: 'tok_synthetic' }) }
  }
  return { calls, fetchImpl }
}

test('the buyer is registered and created with the supplier key, never the default one', async () => {
  const { calls, fetchImpl } = fakeBackend()
  let written
  await supplierBuyer({ read: reader, fetchImpl, write: (path, text, options) => { written = { path, text, options } },
    random: () => 'abc123', secret: () => 'pw-synthetic' })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, 'http://127.0.0.1:19001/auth/customer/emailpass/register')
  assert.equal(calls[1].url, 'http://127.0.0.1:19001/store/customers')
  for (const call of calls) assert.equal(call.init.headers['x-publishable-api-key'], key)
  assert.equal(calls[1].init.headers.authorization, 'Bearer tok_synthetic')
  assert.equal(calls[1].body.email, 'supplier-redirect-abc123@example.test')
})

test('the state file is the disposable state file, written owner-only, and holds the buyer for the runner', async () => {
  const { fetchImpl } = fakeBackend()
  let written
  const result = await supplierBuyer({ read: reader, fetchImpl, write: (path, text, options) => { written = { path, text, options } },
    random: () => 'abc123', secret: () => 'pw-synthetic' })
  assert.equal(written.path, statePath)
  assert.deepEqual(written.options, { mode: 0o600 })
  const state = JSON.parse(written.text)
  assert.equal(state.supplierBuyer.email, 'supplier-redirect-abc123@example.test')
  assert.equal(state.supplierBuyer.password, 'pw-synthetic')
  assert.equal(state.productPage, '/store/' + handle)
  assert.deepEqual(result, { handle, productPage: '/store/organizer-pouch' })
})

test('a refused registration fails the fixture and writes no state', async () => {
  const { fetchImpl } = fakeBackend({ 'http://127.0.0.1:19001/auth/customer/emailpass/register': 401 })
  let wrote = false
  await assert.rejects(supplierBuyer({ read: reader, fetchImpl, write: () => { wrote = true } }), /register answered 401/)
  assert.equal(wrote, false)
})

test('a missing or malformed supplier key fails before any request is made', async () => {
  const { calls, fetchImpl } = fakeBackend()
  await assert.rejects(supplierBuyer({ read: () => '{}', fetchImpl, write: () => {} }), /no supplier publishable key/)
  await assert.rejects(supplierBuyer({ read: () => JSON.stringify({ publishableKey: 'sk_live' }), fetchImpl, write: () => {} }),
    /no supplier publishable key/)
  assert.equal(calls.length, 0)
})
