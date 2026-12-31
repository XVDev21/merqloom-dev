// MILESTONE B1-Q2 (Q): disposable bound-buyer cases for the saved-items route. Runs ONLY inside the dx-a worker, after the profile and
// address DB files, with MERQLOOM_SAVED_ITEMS_PROOF=yes set on the disposable backend (scripts/dx-a-runner.mjs --profile). Synthetic only.
//   node --test scripts/saved-route-db.test.mjs
// Every case reads customer.metadata back natively; the route's answer is never the only evidence.
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { backend, connect, fixture } from './c6-fixtures.mjs'

const secret = () => Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET ?? process.env.C6_BINDING_SECRET, 'hex')
const hex = () => randomBytes(32).toString('hex')
const A = 'auth0|synthetic-saved-a', B = 'auth0|synthetic-saved-b'
const EMAIL_A = 'synthetic-saved-a@example.test', EMAIL_B = 'synthetic-saved-b@example.test'
const longHandle = n => String(n).padStart(3, '0') + 'x'.repeat(125)   // 128 characters, all distinct

function assertion(changes) {
  const facts = fixture()
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: 'https://buyer.example.test/', aud: 'merqloom:buyer',
    store: facts.storeId, channel: facts.channelId, nonce: hex(), exp: Math.floor(Date.now() / 1000) + 45, ...changes })).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', secret()).update(payload).digest('hex')}`
}
async function post(path, header, body = '{}') {
  const response = await fetch(backend + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: header },
    body, signal: AbortSignal.timeout(30000) })
  const text = await response.text()
  return { status: response.status, text, body: (() => { try { return JSON.parse(text) } catch { return null } })(), cache: response.headers.get('cache-control') }
}
const saved = sub => post('/internal/buyer/saved', assertion({ sub, purpose: 'saved' }))
const merge = (sub, handles) => post('/internal/buyer/saved', assertion({ sub, purpose: 'saved-merge', handles }))
const remove = (sub, handle) => post('/internal/buyer/saved', assertion({ sub, purpose: 'saved-remove', handle }))
async function bind(sub, email) {
  const answer = await post('/internal/buyer/session', assertion({ sub, purpose: 'resolve', session: hex(), email }))
  assert.equal(answer.status, 200, `binding ${sub} answered ${answer.status}`)
  return answer.body.customerId
}
const deny = result => { assert.equal(result.status, 404, 'the one deny answer'); assert.equal(JSON.parse(result.text).code, 'BUYER_BINDING_UNAVAILABLE') }

let db, customerA, customerB
const metadata = async customer => (await db.query('select metadata from customer where id = $1', [customer])).rows[0].metadata ?? {}
const snapshot = async customer => JSON.stringify(await metadata(customer))

before(async () => {
  db = await connect()
  customerA = await bind(A, EMAIL_A)
  customerB = await bind(B, EMAIL_B)
})
after(async () => { await db?.end() })

test('setup: two synthetic buyers are bound; the saved list starts empty for each, with the no-store answer', async () => {
  assert.notEqual(customerA, customerB)
  const result = await saved(A)
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { saved: [] })
  assert.equal(result.cache, 'private, no-store')
  assert.equal((await metadata(customerA))['merqloom_saved'], undefined, 'no saved key in the DB yet')
})

test('merge: the handles are written to customer.metadata and read back', async () => {
  const result = await merge(A, ['cable-keeper', 'pen-rest'])
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { saved: ['cable-keeper', 'pen-rest'] })
  assert.deepEqual((await metadata(customerA)).merqloom_saved, ['cable-keeper', 'pen-rest'], 'the DB holds the same list')
})

test('isolation: B reads none of A\'s handles, and B\'s merge never changes A\'s metadata', async () => {
  assert.deepEqual((await saved(B)).body, { saved: [] })
  const aBefore = await snapshot(customerA)
  await merge(B, ['felt-desk-mat'])
  assert.equal(await snapshot(customerA), aBefore, 'A\'s metadata is unchanged by B')
  assert.deepEqual((await metadata(customerB)).merqloom_saved, ['felt-desk-mat'])
})

// A saved list has no ids: a remove acts only on the caller's own list. B removing a handle that only A saved is a no-op on B's
// list (200, B's list as it was) and never touches A. (Corrected after the 9d47414 live run, where the case expected 404.)
test('isolation: B removing a handle only A saved changes only B\'s own list (a no-op), and A\'s metadata is unchanged', async () => {
  const beforeA = await snapshot(customerA)
  const beforeB = await snapshot(customerB)
  const result = await remove(B, 'cable-keeper')
  assert.equal(result.status, 200)
  assert.ok(!JSON.parse(result.text).saved.includes('cable-keeper'), 'B never sees A\'s handle')
  assert.equal(await snapshot(customerA), beforeA)
  assert.equal(await snapshot(customerB), beforeB)
})

test('tampered: a tampered assertion answers 404 and writes nothing', async () => {
  const before = await snapshot(customerA)
  const good = assertion({ sub: A, purpose: 'saved-merge', handles: ['tampered-one'] })
  deny(await post('/internal/buyer/saved', good.slice(0, -1) + (good.endsWith('0') ? '1' : '0')))
  assert.equal(await snapshot(customerA), before)
})

test('expired and over-window assertions answer 404 and write nothing', async () => {
  const before = await snapshot(customerA)
  const now = Math.floor(Date.now() / 1000)
  deny(await post('/internal/buyer/saved', assertion({ sub: A, purpose: 'saved-merge', handles: ['old-one'], exp: now - 1 })))
  deny(await post('/internal/buyer/saved', assertion({ sub: A, purpose: 'saved-merge', handles: ['far-one'], exp: now + 61 })))
  assert.equal(await snapshot(customerA), before)
})

test('replay: the same signed merge works once; the second use is 404 and writes nothing', async () => {
  const header = assertion({ sub: A, purpose: 'saved-merge', handles: ['replay-one'] })
  assert.equal((await post('/internal/buyer/saved', header)).status, 200)
  const after = await snapshot(customerA)
  deny(await post('/internal/buyer/saved', header))
  assert.equal(await snapshot(customerA), after, 'the replay added nothing')
})

test('merge is idempotent: the same handles again leave the DB unchanged', async () => {
  const before = await snapshot(customerA)
  const result = await merge(A, ['cable-keeper', 'pen-rest'])
  assert.equal(result.status, 200)
  assert.deepEqual(result.body, { saved: (await metadata(customerA)).merqloom_saved })
  assert.equal(await snapshot(customerA), before, 'a repeat merge changed nothing in the DB')
})

test('other metadata keys survive a merge (merqloom_work is written natively first and read back after)', async () => {
  await db.query(`update customer set metadata = coalesce(metadata, '{}'::jsonb) || '{"merqloom_work":"company"}'::jsonb where id = $1`, [customerA])
  assert.equal((await merge(A, ['keep-me'])).status, 200)
  const after = await metadata(customerA)
  assert.equal(after.merqloom_work, 'company', 'the work marker survived')
  assert.ok(after.merqloom_saved.includes('keep-me'), 'the saved list grew')
})

test('50 long handles are accepted and stored alongside the one earlier handle: the DB array holds 51', async () => {
  const handles = Array.from({ length: 50 }, (_, index) => longHandle(index))
  const result = await merge(B, handles)
  assert.equal(result.status, 200, 'a batch of 50 is accepted')
  assert.equal(result.body.saved.length, 51, 'the earlier handle plus the 50 new ones')
  assert.equal((await metadata(customerB)).merqloom_saved.length, 51, 'the DB array holds 51')
  assert.ok(handles.every(handle => (result.body.saved).includes(handle)), 'every long handle is stored')
})

test('batch over 50 is refused: 404 and the DB is unchanged', async () => {
  const before = await snapshot(customerA)
  deny(await merge(A, Array.from({ length: 51 }, (_, index) => 'over-' + index)))
  assert.equal(await snapshot(customerA), before)
})

test('remove: a saved handle is removed in the DB and the other handles stay', async () => {
  const result = await remove(A, 'pen-rest')
  assert.equal(result.status, 200)
  const stored = (await metadata(customerA)).merqloom_saved
  assert.equal(stored.includes('pen-rest'), false)
  assert.ok(stored.includes('cable-keeper'))
})
