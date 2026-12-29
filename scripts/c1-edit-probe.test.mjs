// Offline checks for the signed internal calls. A local server plays the backend: it recomputes the MAC from the
// environment-style secret and checks the claims, so the signing scheme is proven here without any stack.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'
import { callRoute, probeConfig, sign } from './c1-edit-probe.mjs'

const env = {
  MERQLOOM_C1_BINDING_SECRET: 'ab'.repeat(32), MERQLOOM_C1_BINDING_ISSUER: 'https://buyer.example.test/',
  MERQLOOM_C1_BINDING_STORE: 'store_1', MERQLOOM_C1_BINDING_CHANNEL: 'sales_1',
}
const config = probeConfig(env)

function parse(authorization, secret) {
  const match = /^Merqloom-Buyer (v1\.[A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(authorization)
  assert.ok(match, 'the authorization header has the storefront format')
  const [, payload, mac] = match
  const expected = createHmac('sha256', Buffer.from(secret, 'hex')).update(payload).digest('hex')
  assert.equal(mac, expected, 'the MAC is HMAC-SHA256 of the payload with the hex-decoded secret')
  return JSON.parse(Buffer.from(payload.slice(3), 'base64url').toString('utf8'))
}

test('a signed header carries the storefront claims, a fresh nonce, and a 45 second expiry', () => {
  const now = 1_800_000_000_000
  const claims = parse(sign(config, { purpose: 'cart', sub: 'sub_1', session: 'cd'.repeat(32), cart: 'cart_1' }, now), env.MERQLOOM_C1_BINDING_SECRET)
  assert.equal(claims.iss, env.MERQLOOM_C1_BINDING_ISSUER)
  assert.equal(claims.aud, 'merqloom:buyer')
  assert.equal(claims.store, 'store_1')
  assert.equal(claims.channel, 'sales_1')
  assert.match(claims.nonce, /^[a-f0-9]{64}$/)
  assert.equal(claims.exp, Math.floor(now / 1000) + 45)
  assert.equal(claims.purpose, 'cart')
  const again = parse(sign(config, { purpose: 'cart', sub: 'sub_1', session: 'cd'.repeat(32), cart: 'cart_1' }, now), env.MERQLOOM_C1_BINDING_SECRET)
  assert.notEqual(claims.nonce, again.nonce, 'each call gets a fresh nonce')
})

test('the edit fields travel in the signed claims', () => {
  const claims = parse(sign(config, { purpose: 'cart-edit', lease: 'ef'.repeat(32), line: 'cali_1', shown: 2, quantity: 3, revision: '4' }),
    env.MERQLOOM_C1_BINDING_SECRET)
  assert.deepEqual([claims.purpose, claims.lease, claims.line, claims.shown, claims.quantity, claims.revision],
    ['cart-edit', 'ef'.repeat(32), 'cali_1', 2, 3, '4'])
})

test('a short or non-hex secret is refused before anything is signed', () => {
  assert.throws(() => probeConfig({ ...env, MERQLOOM_C1_BINDING_SECRET: 'ab' }), /incomplete/)
  assert.throws(() => probeConfig({ ...env, MERQLOOM_C1_BINDING_STORE: '' }), /incomplete/)
})

test('callRoute posts an empty body with the signed header to the internal route, and returns the status and body', async () => {
  const seen = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      seen.push({ url: request.url, method: request.method, body, authorization: request.headers.authorization })
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ outcome: 'written', code: 'saved' }))
    })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const backend = `http://127.0.0.1:${server.address().port}`
    const result = await callRoute(config, backend, 'cart/edit', { purpose: 'cart-edit', lease: 'ef'.repeat(32) })
    assert.deepEqual(result, { status: 200, body: { outcome: 'written', code: 'saved' } })
    assert.equal(seen[0].url, '/internal/buyer/cart/edit')
    assert.equal(seen[0].method, 'POST')
    assert.equal(seen[0].body, '{}')
    parse(seen[0].authorization, env.MERQLOOM_C1_BINDING_SECRET)
  } finally {
    server.close()
  }
})
