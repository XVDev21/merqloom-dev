// PREVIEW-BINDING narrowing (Q): the cart-transfer blocks refuse only a protected cart, so ordinary preview carts work as before.
// Behaviour through the guard with fakes, and structure pins on the middleware table. Offline.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

registerHooks({ resolve(specifier, context, next) { try { return next(specifier, context) } catch (error) { if (!specifier.startsWith('.')) throw error; return next(specifier + '.ts', context) } } })
const { refuseProtectedCart } = await import('../apps/backend/src/modules/buyer-ownership/cart-guard.ts')

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')

// A fake response and next: refused means the answer ran and next did not.
function run(middleware, req) {
  const calls = { answered: 0, next: [] }
  const res = {}
  return middleware(req, res, (...args) => calls.next.push(args)).then(() => ({ calls, res }))
}
const answer = calls => res => { calls.answered += 1; calls.res = res }
const guard = ({ cartOf, protectedCarts = [], fail = false }) => {
  const seen = []
  const isProtected = async (_req, cart) => { seen.push(cart); if (fail) throw new Error('lookup failed'); return protectedCarts.includes(cart) }
  return { seen, isProtected }
}

function harness(options, cartOf) {
  const { seen, isProtected } = guard(options)
  const calls = { answered: 0 }
  const middleware = refuseProtectedCart(cartOf, { isProtected }, res => { calls.answered += 1; calls.res = res })
  return { seen, calls, middleware }
}

const req = (params = {}, body = {}) => ({ params, body })

for (const [route, cartOf, params, body] of [
  ['DELETE /store/carts/:id/line-items/:line_id', req => req.params.id, { id: 'cart_1', line_id: 'li_1' }],
  ['POST /store/carts/:id/promotions', req => req.params.id, { id: 'cart_1' }],
  ['DELETE /store/carts/:id/promotions', req => req.params.id, { id: 'cart_1' }],
  ['POST /store/carts/:id/taxes', req => req.params.id, { id: 'cart_1' }],
]) {
  test(`${route}: an ordinary cart passes to next, a protected cart is refused with the checkout answer, a lookup error refuses`, async () => {
    const ordinary = harness({ protectedCarts: [] }, cartOf)
    const ok = await ordinary.middleware(req(params, body), {}, (...args) => ordinary.calls.next = args)
    assert.equal(ordinary.calls.answered, 0)
    assert.deepEqual(ordinary.seen, ['cart_1'])
    assert.deepEqual(ordinary.calls.next, [], 'ordinary cart: next is called with no error')

    const protectedCart = harness({ protectedCarts: ['cart_1'] }, cartOf)
    await protectedCart.middleware(req(params, body), {}, () => { protectedCart.calls.nextCalled = true })
    assert.equal(protectedCart.calls.answered, 1, 'protected cart: refused')
    assert.equal(protectedCart.calls.nextCalled, undefined, 'protected cart: next is not called')

    const failing = harness({ fail: true }, cartOf)
    let passedError
    await failing.middleware(req(params, body), {}, error => { passedError = error })
    assert.match(passedError.message, /lookup failed/, 'lookup error goes to next as an error, which refuses')
    assert.equal(failing.calls.answered, 0)
  })
}

test('POST /store/payment-collections: the cart comes from body.cart_id; a protected cart is refused, an ordinary one passes', async () => {
  const cartOf = async request => { const id = request.body?.cart_id; return typeof id === 'string' && id ? id : undefined }
  const ordinary = harness({ protectedCarts: [] }, cartOf)
  await ordinary.middleware(req({}, { cart_id: 'cart_1' }), {}, error => { ordinary.calls.next = error })
  assert.equal(ordinary.calls.answered, 0)
  assert.equal(ordinary.calls.next, undefined)
  const protectedCart = harness({ protectedCarts: ['cart_1'] }, cartOf)
  await protectedCart.middleware(req({}, { cart_id: 'cart_1' }), {}, () => { protectedCart.calls.nextCalled = true })
  assert.equal(protectedCart.calls.answered, 1)
  assert.equal(protectedCart.calls.nextCalled, undefined)
  const failing = harness({ fail: true }, cartOf)
  let passedError
  await failing.middleware(req({}, { cart_id: 'cart_1' }), {}, error => { passedError = error })
  assert.match(passedError.message, /lookup failed/)
})

test('POST /store/payment-collections with a missing or invalid cart_id is left to native validation: no lookup, no refusal', async () => {
  const cartOf = async request => { const id = request.body?.cart_id; return typeof id === 'string' && id ? id : undefined }
  for (const body of [{}, { cart_id: '' }, { cart_id: 42 }, { cart_id: null }]) {
    const h = harness({ protectedCarts: ['cart_1'] }, cartOf)
    let passed = false
    await h.middleware(req({}, body), {}, () => { passed = true })
    assert.equal(passed, true, JSON.stringify(body))
    assert.equal(h.seen.length, 0, 'no lookup was made')
    assert.equal(h.calls.answered, 0)
  }
})

test('POST /store/payment-collections/:id/payment-sessions: the cart comes from the collection link; a collection with no resolvable cart is refused (fail closed)', async () => {
  const linkFor = { pc_ok: 'cart_1', pc_protected: 'cart_2' }
  const cartOf = async request => linkFor[request.params.id] ?? null
  const ordinary = harness({ protectedCarts: ['cart_2'] }, cartOf)
  let passed = false
  await ordinary.middleware(req({ id: 'pc_ok' }), {}, () => { passed = true })
  assert.equal(passed, true, 'an ordinary collection passes')
  assert.deepEqual(ordinary.seen, ['cart_1'])
  const protectedCart = harness({ protectedCarts: ['cart_2'] }, cartOf)
  await protectedCart.middleware(req({ id: 'pc_protected' }), {}, () => { protectedCart.calls.nextCalled = true })
  assert.equal(protectedCart.calls.answered, 1, 'a protected collection is refused')
  const unresolved = harness({ protectedCarts: [] }, cartOf)
  await unresolved.middleware(req({ id: 'pc_unknown' }), {}, () => { unresolved.calls.nextCalled = true })
  assert.equal(unresolved.calls.answered, 1, 'a collection with no link is refused')
  assert.equal(unresolved.calls.nextCalled, undefined)
  assert.equal(unresolved.seen.length, 0, 'an unresolved collection is never looked up as a cart')
})

test('the refusal is the same checkout answer the blocks gave before: 404 CHECKOUT_UNAVAILABLE, no store caching', () => {
  const service = read('apps/backend/src/api/store/carts/completion-access.ts')
  assert.ok(service.includes("res.status(status).json({error:{code:'CHECKOUT_UNAVAILABLE'}})"))
})

test('the middleware table: the five blocks refuse only a protected cart; the reserved-field refusals and the totals 409 are unchanged', () => {
  const middlewares = read('apps/backend/src/api/middlewares.ts')
  for (const old of [
    "{ matcher: '/store/carts/:id/line-items/:line_id', method:['DELETE' as const],\n        middlewares: [(_req: MedusaRequest, res: MedusaResponse) => checkoutUnavailable(res)] }",
    "{ matcher: '/store/carts/:id/promotions', method:['POST' as const, 'DELETE' as const],\n        middlewares: [(_req: MedusaRequest, res: MedusaResponse) => checkoutUnavailable(res)] }",
  ]) assert.equal(middlewares.includes(old), false, 'the unconditional block is gone: ' + old.slice(0, 60))
  assert.equal(middlewares.includes("...['/store/payment-collections', '/store/payment-collections/:id/payment-sessions', '/store/carts/:id/taxes'].map"), false, 'the unconditional payment and tax blocks are gone')
  for (const matcher of ["'/store/carts/:id/line-items/:line_id', method:['DELETE' as const]", "'/store/carts/:id/promotions', method:['POST' as const, 'DELETE' as const]",
    "'/store/carts/:id/taxes', method:['POST' as const]", "'/store/payment-collections', method:['POST' as const]",
    "'/store/payment-collections/:id/payment-sessions', method:['POST' as const]"]) {
    assert.ok(middlewares.includes(matcher), 'narrowed block for ' + matcher)
  }
  assert.ok(middlewares.includes("refuseProtectedCart("), 'the blocks use the protected-cart guard')
  assert.ok(middlewares.includes("{ matcher: '/store/carts/:id/complete', method:['POST' as const],"), '/complete is unchanged')
  assert.ok(middlewares.includes("refuseReservedField(bodyItems)") && middlewares.includes("refuseReservedField(body => [body])"), 'reserved-field refusals unchanged')
  assert.ok(middlewares.includes("res.status(409).json({ code: 'CART_TOTALS_UNCONFIRMED' })"), 'the totals 409 is unchanged')
})
