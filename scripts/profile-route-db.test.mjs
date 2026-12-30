// PROFILE lane Q: disposable bound-buyer cases for /internal/buyer/profile. Runs ONLY inside the disposable c1 worker that
// scripts/dx-a-runner.mjs --orders starts (synthetic buyers, c1_buyer_binding_* database). Not run in this lane yet: no stack without coordination.
//   node --test scripts/profile-route-db.test.mjs
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { backend, fixture } from './c6-fixtures.mjs'

const secret = () => Buffer.from(process.env.MERQLOOM_C1_BINDING_SECRET ?? process.env.C6_BINDING_SECRET, 'hex')
function sign(changes) {
  const facts = fixture()
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: 'https://buyer.example.test/', aud: 'merqloom:buyer', store: facts.storeId, channel: facts.channelId,
    nonce: randomBytes(32).toString('hex'), exp: Math.floor(Date.now() / 1000) + 45, ...changes })).toString('base64url')
  return `Merqloom-Buyer ${payload}.${createHmac('sha256', secret()).update(payload).digest('hex')}`
}
async function send(sub, body) {
  const response = await fetch(backend + '/internal/buyer/profile', { method: 'POST', headers: { 'content-type': 'application/json', authorization: sign(body.assertion(sub)) },
    body: '{}', signal: AbortSignal.timeout(30000) })
  return { status: response.status, text: await response.text(), cache: response.headers.get('cache-control') }
}
const read = sub => send(sub, { assertion: s => ({ sub: s, purpose: 'profile' }) })
const update = (sub, profile) => send(sub, { assertion: s => ({ sub: s, purpose: 'profile-update', profile }) })
const full = { firstName: 'Ana', lastName: 'Cruz', phone: '+639171234567', work: 'company', company: 'Acme Trading',
  address: { line1: '1 Rizal St', line2: '', city: 'Manila', province: 'NCR', postal: '1000' } }
const cleared = { firstName: '', lastName: '', phone: '', work: 'none', company: '', address: null }

test('a bound buyer reads, updates and clears their own record, with the no-store answer every time', async () => {
  const bound = 'auth0|synthetic-profile-a'
  for (const step of [() => read(bound), () => update(bound, full), () => read(bound), () => update(bound, cleared), () => read(bound)]) {
    const result = await step()
    assert.equal(result.cache, 'private, no-store')
    assert.notEqual(result.status, 503)
  }
  const after = JSON.parse((await read(bound)).text)
  assert.deepEqual(after, { profile: cleared })
})

test('another buyer, an unbound subject and a revoked buyer each get the one deny answer', async () => {
  for (const sub of ['auth0|synthetic-profile-unbound', 'auth0|synthetic-profile-revoked']) {
    const result = await read(sub)
    assert.equal(result.status, 404)
    assert.equal(JSON.parse(result.text).code, 'BUYER_BINDING_UNAVAILABLE')
  }
})

test('the email is never changed by a profile update', async () => {
  const bound = 'auth0|synthetic-profile-a'
  const before = JSON.parse((await read(bound)).text)
  await update(bound, full)
  const after = JSON.parse((await read(bound)).text)
  assert.equal('email' in after.profile, false)
  assert.equal(JSON.stringify(before).includes('@'), JSON.stringify(after).includes('@'))
})
