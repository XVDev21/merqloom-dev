// PREVIEW-BINDING (Q): on the local preview, /internal/buyer/* answers only the Compose-network host name. A host-port request
// (127.0.0.1:19000) is refused before any work. The disposable proofs are unchanged. Offline, inside the dependency image.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { internalIngressAllowed } = await import('../apps/backend/src/modules/buyer-ownership/ingress.ts')

const preview = { MERQLOOM_C1_BINDING_TARGET: 'local-preview', NODE_ENV: 'development', MERQLOOM_BUYER_INTERNAL_HOST: 'backend:9000',
  DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://merqloom:x@postgres:5432/merqloom' }

test('a request from the Compose network (the storefront, backend:9000) is allowed on the preview', () => {
  assert.equal(internalIngressAllowed(preview, 'backend:9000'), true)
})

test('a request through the host port (127.0.0.1:19000) is refused on the preview', () => {
  assert.equal(internalIngressAllowed(preview, '127.0.0.1:19000'), false)
})

test('a request through localhost is refused on the preview', () => {
  assert.equal(internalIngressAllowed(preview, 'localhost:19000'), false)
})

test('a request with no host header is refused on the preview', () => {
  assert.equal(internalIngressAllowed(preview, undefined), false)
})

test('the preview fails closed when the internal host is not configured', () => {
  const { MERQLOOM_BUYER_INTERNAL_HOST: _drop, ...env } = preview
  assert.equal(internalIngressAllowed(env, 'backend:9000'), false)
})

test('the disposable proofs are unchanged by the ingress rule', () => {
  const disposable = { DATABASE_URL: 'postgres://u:x@postgres:5432/c1_buyer_binding_fresh', MERQLOOM_C1_BINDING_DATABASE_URL: 'postgres://u:x@postgres:5432/c1_buyer_binding_fresh' }
  assert.equal(internalIngressAllowed(disposable, '127.0.0.1:19001'), true)
})

test('the internal guard is registered for every internal buyer route', () => {
  const source = readFileSync(new URL('../apps/backend/src/api/middlewares.ts', import.meta.url), 'utf8')
  for (const route of ['session', 'orders', 'profile', 'transfer', 'cart']) assert.ok(source.includes(`/internal/buyer/${route}`), route)
  assert.ok(source.includes('internalIngressAllowed'), 'the middleware calls the ingress rule')
})
