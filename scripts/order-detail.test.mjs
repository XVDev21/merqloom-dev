// B3 (Opus): the order detail contract. Backend detailOf (internal/buyer/orders/detail.ts) and storefront readDetail
// (store/account/orders/detail-types.ts): native fields only, nothing invented, tracking only from a fulfillment label.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createRequire } from 'node:module'

const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const ts = require('typescript')
const load = (path, deps = {}) => {
  const out = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', 'require', out)(module, module.exports, id => deps[id] ?? require(id))
  return module.exports
}
// MathBN stand-in: amounts arrive as numbers or { value } objects in the workflow result.
const MathBN = { convert: value => ({ toFixed: () => String(typeof value === 'object' && value ? value.value : value) }) }
const { detailOf, detailFields } = load('../apps/backend/src/api/internal/buyer/orders/detail.ts', { '@medusajs/framework/utils': { MathBN } })
const { readDetail } = load('../apps/storefront/src/app/store/account/orders/detail-types.ts')

const full = {
  item_subtotal: { value: '900' }, shipping_total: 50,
  items: [{ id: 'oli_1', title: 'Desk tray', variant_title: 'Natural ash', quantity: 2, unit_price: { value: '450' }, total: 900 }],
  shipping_address: { first_name: 'Ana', last_name: 'Cruz', address_1: '1 Sample Street', address_2: '', city: 'Cebu City', province: 'Cebu', postal_code: '6000', phone: '+639171234567' },
  fulfillments: [
    { shipped_at: '2026-12-30T02:00:00Z', delivered_at: null, labels: [{ tracking_number: 'TRK1', tracking_url: 'https://track.example/TRK1' }, { tracking_number: 'TRK1', tracking_url: null }] },
    { shipped_at: '2026-12-29T02:00:00Z', delivered_at: null, canceled_at: '2026-12-29T03:00:00Z', labels: [{ tracking_number: 'GONE', tracking_url: null }] },
  ],
}

test('the detail carries items, address, dates and tracking from native fields, with amounts as numbers', () => {
  const detail = detailOf(full)
  assert.equal(detail.item_subtotal, 900)
  assert.equal(detail.shipping_total, 50)
  assert.deepEqual(detail.items, [{ id: 'oli_1', title: 'Desk tray', variant_title: 'Natural ash', quantity: 2, unit_price: 450, total: 900 }])
  assert.deepEqual(detail.shipping_address, { first_name: 'Ana', last_name: 'Cruz', address_1: '1 Sample Street', address_2: null, city: 'Cebu City', province: 'Cebu', postal_code: '6000', phone: '+639171234567' })
  // A cancelled fulfillment's date and label are ignored; a repeated tracking number is shown once.
  assert.equal(detail.shipped_at, '2026-12-30T02:00:00.000Z')
  assert.equal(detail.delivered_at, null)
  assert.deepEqual(detail.tracking, [{ number: 'TRK1', url: 'https://track.example/TRK1' }])
})

test('nothing is invented: no fulfillment means no tracking and no dates; no street means no address', () => {
  const detail = detailOf({ items: null, shipping_address: { city: 'Cebu' }, fulfillments: null })
  assert.deepEqual(detail.tracking, [])
  assert.equal(detail.shipped_at, null)
  assert.equal(detail.delivered_at, null)
  assert.equal(detail.shipping_address, null)
  assert.deepEqual(detail.items, [])
})

test('delivered only when every live fulfillment is delivered, at the latest delivery', () => {
  const partly = detailOf({ fulfillments: [{ shipped_at: '2026-12-29T00:00:00Z', delivered_at: '2026-12-30T00:00:00Z' }, { shipped_at: '2026-12-29T00:00:00Z', delivered_at: null }] })
  assert.equal(partly.delivered_at, null)
  const all = detailOf({ fulfillments: [{ delivered_at: '2026-12-30T00:00:00Z' }, { delivered_at: '2026-12-31T00:00:00Z' }] })
  assert.equal(all.delivered_at, '2026-12-31T00:00:00.000Z')
})

test('a tracking link is passed on only when it is http(s)', () => {
  for (const url of ['javascript:alert(1)', 'data:text/html,x', 'not a url', ''])
    assert.deepEqual(detailOf({ fulfillments: [{ labels: [{ tracking_number: 'T', tracking_url: url }] }] }).tracking, [{ number: 'T', url: null }])
})

test('the storefront reader accepts the backend answer and refuses wrong shapes without inventing values', () => {
  const answer = { ...detailOf(full), created_at: '2026-12-28T00:00:00.000Z', id: 'order_1' }
  const detail = readDetail(answer)
  assert.deepEqual(detail.items, answer.items)
  assert.deepEqual(detail.tracking, answer.tracking)
  assert.equal(detail.created_at, '2026-12-28T00:00:00.000Z')
  const empty = readDetail({ items: 'x', shipping_address: [], tracking: [{ number: '' }, { url: 'https://x' }], shipped_at: 'soon', item_subtotal: '9' })
  assert.deepEqual(empty, { item_subtotal: 0, shipping_total: 0, created_at: null, items: [], shipping_address: null, shipped_at: null, delivered_at: null, tracking: [] })
  assert.deepEqual(readDetail({ tracking: [{ number: 'T', url: 'javascript:x' }] }).tracking, [{ number: 'T', url: null }])
  assert.deepEqual(readDetail(null).items, [])
})

test('only the detail reads the extra fields; the list stays light', () => {
  const route = readFileSync(new URL('../apps/backend/src/api/internal/buyer/orders/route.ts', import.meta.url), 'utf8')
  assert.match(route, /getOrderDetailWorkflow\(req\.scope\)\.run\(\{ input:\{ order_id:identity\.order, filters, fields:\[\.\.\.fields, \.\.\.detailFields\] \} \}\)/)
  assert.match(route, /getOrdersListWorkflow\(req\.scope\)\.run\(\{ input:\{ fields,\n/)
  assert.match(route, /res\.json\(\{ order:\{ \.\.\.order, \.\.\.detailOf\(result as never\) \} \}\)/)
  for (const field of ['items.title', 'shipping_address.address_1', 'fulfillments.labels.tracking_number']) assert.ok(detailFields.includes(field))
  // No customer email or id is part of the detail.
  assert.ok(!detailFields.some(field => /email|customer/.test(field)))
})
