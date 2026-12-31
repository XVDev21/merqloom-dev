// B2 (Opus): behaviour of "Review changes and continue" (action=accept-prices) in store/cart/action/route.ts, run with the
// real price-change helpers and stand-ins for the session, store lookup and native cart writes. Offline.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const root = new URL('../apps/storefront/', import.meta.url)
const require = createRequire(new URL('package.json', root))
const ts = require('typescript')
const { NextRequest } = require('next/server')
const origin = 'https://shop.example.test'
function load(file, deps = {}) {
  const source = readFileSync(new URL('src/app/store/' + file, root), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const out = {}
  new Function('require', 'exports', js)(id => deps[id] ?? require(id), out)
  return out
}
const security = load('form-security.ts')
const limit = load('body-limit.ts')
const prices = load('cart/price-change.ts')
const agreed = price => ({ merqloom_added_price: String(price), merqloom_added_currency: 'usd', note: 'kept' })

// Two lines: a at 10 now 12, b at 5 unchanged. current is the catalog price by variant; a write of a line takes that price.
async function accept({ fields = {}, current = { v_a: 12, v_b: 5 }, lookupFails = false, failOn = null, drift = null } = {}) {
  const lines = [
    { id: 'a', variant_id: 'v_a', product_handle: 'tray', quantity: 2, unit_price: 10, metadata: agreed(10) },
    { id: 'b', variant_id: 'v_b', product_handle: 'tray', quantity: 1, unit_price: 5, metadata: agreed(5) },
  ]
  const writes = [], saves = []
  const catalog = () => ({ variants: Object.entries(current).map(([id, amount]) => ({ id, calculated_price: { currency_code: 'usd', calculated_amount: amount } })) })
  const { POST } = load('cart/action/route.ts', {
    '../../form-security': security, '../../body-limit': limit, '../price-change': prices,
    '../../catalog': { getProduct: async () => { if (lookupFails) throw new Error('store down'); return catalog() }, isSupplierProofProduct: () => false },
    '../../buyer-session': { buyerForCart: async () => null, getSessionCart: async () => ({ currency_code: 'usd', completed_at: null, items: lines.map(line => ({ ...line })) }) },
    '../../session': { readSession: async () => ({ token: 't', session: { cartId: 'cart_1', phase: 'open' } }), withSessionLock: async (_, fn) => ({ busy: false, value: await fn() }),
      saveSession: async () => saves.push('save'), browserSessionActive: async () => true },
    '../../cart-native': { StoreFailure: class extends Error {}, native: async (path, body) => {
      const id = path.split('/').pop()
      if (id === failOn) throw new Error('native write failed')
      writes.push({ path, body })
      const line = lines.find(item => item.id === id)
      Object.assign(line, { unit_price: current[line.variant_id], metadata: body.metadata })
      if (drift) Object.assign(current, drift)
    } },
  })
  const response = await POST(new NextRequest(origin + '/store/cart/action', { method: 'POST', headers: { origin, host: 'shop.example.test' },
    body: new URLSearchParams({ action: 'accept-prices', next: '/store/checkout', prices: 'a=12', ...fields }) }))
  return { status: response.status, location: response.headers.get('location')?.replace(origin, ''), writes, saves }
}

test('confirming writes only the changed line natively, with its own quantity and the agreed price, then continues', async () => {
  const result = await accept()
  assert.equal(result.status, 303)
  assert.equal(result.location, '/store/checkout')
  assert.deepEqual(result.writes, [{ path: 'carts/cart_1/line-items/a', body: { quantity: 2, metadata: { ...agreed(12) } } }])
  assert.deepEqual(result.saves, ['save'])
})

test('a price that changed again after the buyer saw it writes nothing and shows the cart again', async () => {
  const result = await accept({ fields: { prices: 'a=11' } })
  assert.equal(result.location, '/store/cart?error=prices')
  assert.deepEqual(result.writes, [])
})

test('an unreadable product fails closed: nothing is written', async () => {
  const result = await accept({ lookupFails: true })
  assert.equal(result.location, '/store/cart?error=unavailable')
  assert.deepEqual(result.writes, [])
})

test('a price that moves during the write is caught by the check after it', async () => {
  const result = await accept({ drift: { v_a: 13 } })
  assert.equal(result.location, '/store/cart?error=prices')
  assert.equal(result.writes.length, 1)
})

test('a failed native write answers with a cart message, never a blank page', async () => {
  const result = await accept({ failOn: 'a' })
  assert.equal(result.status, 303)
  assert.equal(result.location, '/store/cart?error=service')
  assert.deepEqual(result.writes, [])
})

test('with nothing to confirm the buyer continues without a write, and an unknown destination returns to the cart', async () => {
  const same = await accept({ current: { v_a: 10, v_b: 5 }, fields: { prices: '' } })
  assert.equal(same.location, '/store/checkout')
  assert.deepEqual(same.writes, [])
  const away = await accept({ fields: { next: 'https://evil.example/' } })
  assert.equal(away.location, '/store/cart?notice=prices')
})

test('two changed lines are confirmed in one go; a failure on the second keeps the first and answers a cart message', async () => {
  const both = await accept({ current: { v_a: 12, v_b: 6 }, fields: { prices: 'a=12;b=6' } })
  assert.equal(both.location, '/store/checkout')
  assert.deepEqual(both.writes.map(write => [write.path, write.body.metadata.merqloom_added_price]), [['carts/cart_1/line-items/a', '12'], ['carts/cart_1/line-items/b', '6']])
  const half = await accept({ current: { v_a: 12, v_b: 6 }, fields: { prices: 'a=12;b=6' }, failOn: 'b' })
  assert.equal(half.location, '/store/cart?error=service')
  assert.deepEqual(half.writes.map(write => write.path), ['carts/cart_1/line-items/a'])
})

test('a variant with no price in the cart currency is never confirmed blind', async () => {
  const result = await accept({ current: { v_a: 12 } })
  assert.equal(result.location, '/store/cart?error=unavailable')
  assert.deepEqual(result.writes, [])
})
