// PREVIEW-BINDING (Q): on the local preview, /internal/buyer/* answers only a request whose TCP peer is a storefront container
// address inside the explicit Compose subnet. The Host header is client-controlled and is not used. Offline, dependency image.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { internalIngressAllowed } = await import('../apps/backend/src/modules/buyer-ownership/ingress.ts')

const preview = { MERQLOOM_C1_BINDING_TARGET: 'local-preview', NODE_ENV: 'development',
  MERQLOOM_BUYER_INTERNAL_SUBNET: '172.28.0.0/16', MERQLOOM_BUYER_INTERNAL_GATEWAY: '172.28.0.1',
  DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom' }

test('a storefront container address inside the Compose subnet is allowed on the preview', () => {
  assert.equal(internalIngressAllowed(preview, '172.28.0.3'), true)
})

test('the Compose gateway is refused: host-port traffic arrives from it', () => {
  assert.equal(internalIngressAllowed(preview, '172.28.0.1'), false)
})

test('an address outside the Compose subnet is refused', () => {
  assert.equal(internalIngressAllowed(preview, '127.0.0.1'), false)
  assert.equal(internalIngressAllowed(preview, '172.29.0.3'), false)
})

test('an IPv4-mapped IPv6 peer is judged by its IPv4 address', () => {
  assert.equal(internalIngressAllowed(preview, '::ffff:172.28.0.3'), true)
  assert.equal(internalIngressAllowed(preview, '::ffff:172.28.0.1'), false)
})

test('a missing or malformed peer address is refused', () => {
  assert.equal(internalIngressAllowed(preview, undefined), false)
  assert.equal(internalIngressAllowed(preview, ''), false)
  assert.equal(internalIngressAllowed(preview, 'not-an-address'), false)
})

test('a gateway outside the Compose subnet is refused: it would make the host-port refusal meaningless', () => {
  const outside = { ...preview, MERQLOOM_BUYER_INTERNAL_GATEWAY: '172.29.0.1' }
  assert.equal(internalIngressAllowed(outside, '172.28.0.3'), false, 'a container address is refused when the gateway is outside the subnet')
  assert.equal(internalIngressAllowed(outside, '172.29.0.1'), false, 'the gateway address itself is refused')
  assert.equal(internalIngressAllowed({ ...preview, MERQLOOM_BUYER_INTERNAL_GATEWAY: '172.28.0.1' }, '172.28.0.3'), true, 'the inside gateway still leaves the container allowed')
})

test('the preview fails closed when the subnet or gateway is not configured or malformed', () => {
  for (const change of [{ MERQLOOM_BUYER_INTERNAL_SUBNET: undefined }, { MERQLOOM_BUYER_INTERNAL_GATEWAY: undefined },
    { MERQLOOM_BUYER_INTERNAL_SUBNET: '172.28.0.0' }, { MERQLOOM_BUYER_INTERNAL_SUBNET: '172.28.0.0/33' },
    { MERQLOOM_BUYER_INTERNAL_GATEWAY: '172.28.0.999' }]) {
    assert.equal(internalIngressAllowed({ ...preview, ...change }, '172.28.0.3'), false, JSON.stringify(change))
  }
})

test('a spoofed Host header does not admit a host-port peer', () => {
  // The guard takes only the peer address; a client-chosen Host value has no input to it.
  assert.equal(internalIngressAllowed(preview, '127.0.0.1'), false)
})

test('the disposable proofs are unchanged by the ingress rule', () => {
  const disposable = { DATABASE_URL: 'postgres://u:x@postgres:5432/c1_buyer_binding_fresh', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://u:x@postgres:5432/c1_buyer_binding_fresh' }
  assert.equal(internalIngressAllowed(disposable, '127.0.0.1'), true)
})

test('the internal guard is registered for every internal buyer route and reads the peer address', () => {
  const source = readFileSync(new URL('../apps/backend/src/api/middlewares.ts', import.meta.url), 'utf8')
  for (const route of ['session', 'orders', 'profile', 'transfer', 'cart']) assert.ok(source.includes(`/internal/buyer/${route}`), route)
  assert.ok(source.includes('internalIngressAllowed(process.env, req.socket?.remoteAddress)'), 'the guard takes the peer address')
  assert.ok(!source.includes('req.headers.host'), 'the Host header is not used')
})
