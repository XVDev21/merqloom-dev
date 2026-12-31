// B3: the shopper's order page shows items, address, dates and tracking, and never a step nothing reported. Offline.
import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const root = new URL('../apps/storefront/', import.meta.url)
const need = createRequire(new URL('package.json', root))
const ts = need('typescript'), React = need('react'), { renderToStaticMarkup } = need('react-dom/server')

function load(path, modules) {
  const file = new URL('src/app/store/account/orders/' + path, root)
  assert.ok(existsSync(file), path + ' does not exist')
  const code = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const exports = {}
  new Function('exports', 'require', 'module', code)(exports, name => {
    if (Object.hasOwn(modules, name)) return modules[name]
    if (name === 'react/jsx-runtime' || name === 'react') return need(name)
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    assert.fail('unexpected import ' + name)
  }, { exports })
  return exports
}
const link = { __esModule:true, default:({ prefetch:_, ...rest }) => React.createElement('a', rest) }
const money = (amount, currency) => currency.toUpperCase() + ' ' + amount.toFixed(2)
const { readDetail } = load('detail-types.ts', {})
const View = load('[id]/order-detail.tsx', { 'next/link':link, '../../../cart-native':{ money } }).default

const order = changes => ({ id:'order_1', display_id:1007, currency_code:'php', total:1290, status:'pending',
  state:{ key:'shipped', label:'On its way', next:'' }, item_subtotal:1190, shipping_total:100, created_at:'2026-12-28T17:30:00Z',
  items:[{ id:'i1', title:'Sample desk tray', variant_title:'Natural ash', quantity:1, unit_price:990, total:990 },
    { id:'i2', title:'Sample pouch', variant_title:null, quantity:2, unit_price:100, total:200 }],
  shipping_address:{ first_name:'Sample', last_name:'Shopper', address_1:'1 Sample Street', address_2:null, city:'Sample City', province:'Cebu', postal_code:'6000', phone:null },
  shipped_at:'2026-12-30T02:00:00Z', delivered_at:null, tracking:[{ number:'SAMPLE123', url:'https://courier.example.test/SAMPLE123' }], ...changes })
const html = changes => renderToStaticMarkup(React.createElement(View, { order:order(changes), detail:readDetail(order(changes)), href:'/store/account/orders/order_1' }))
const words = changes => html(changes).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

test('the precise state, number, items and totals are shown', () => {
  const text = words()
  assert.match(text, /On its way/); assert.match(text, /Order #1007/)
  assert.match(text, /Sample desk tray Natural ash 1 × PHP 990\.00 PHP 990\.00/)
  assert.match(text, /Sample pouch 2 × PHP 100\.00 PHP 200\.00/)
  assert.match(text, /Item subtotal PHP 1190\.00 Shipping PHP 100\.00 Total PHP 1290\.00/)
  assert.match(html(), /data-order-state="shipped"/); assert.match(html(), /href="\/store\/account\/orders\/order_1">Refresh status/)
})

test('only dates that exist are shown, in Manila', () => {
  const text = words()
  assert.match(text, /Ordered 29 December 2026/); assert.match(text, /Shipped 30 December 2026/)
  assert.doesNotMatch(text, /Delivered/)
  assert.doesNotMatch(words({ shipped_at:null }), /Shipped/)
})

test('tracking links only a web address; with none it says so and invents no step', () => {
  assert.match(html(), /<a href="https:\/\/courier\.example\.test\/SAMPLE123" rel="noreferrer">SAMPLE123<\/a>/)
  for (const url of [null, 'javascript:alert(1)']) {
    // readDetail drops anything that is not a web address.
    const out = html({ tracking:[{ number:'SAMPLE9', url }] })
    assert.match(out, /SAMPLE9/); assert.doesNotMatch(out, /javascript:|<a[^>]*>SAMPLE9/)
  }
  const none = words({ tracking:[], shipped_at:null })
  assert.match(none, /No tracking yet/); assert.doesNotMatch(none, /Out for delivery|In transit|Shipped/)
})

test('the delivery address is shown, or its absence is said', () => {
  assert.match(words(), /Sample Shopper 1 Sample Street Sample City, Cebu 6000/)
  assert.doesNotMatch(words({ shipping_address:null }), /Delivery address|Sample Street/)
  assert.match(words({ shipping_address:{ address_1:'9 Sample Road' } }), /Delivery address 9 Sample Road/)
})

// ---- the page hands a detailed answer to the view and keeps the status card for anything less
async function page(found) {
  const { default:Page } = load('[id]/page.tsx', { 'next/link':link, 'next/navigation':{ notFound:() => {}, redirect:() => {} },
    '../../../buyer-session':{ readBuyer:async () => null, signInPath:p => p }, '../../../cart-native':{ isStoreCurrency:() => true, money, native:async () => ({}), StoreFailure:class {} },
    '../../../supplier-config':{ supplierProofKey:() => '' }, '../../../test-mode-notice':{ __esModule:true, default:() => null },
    '../../ownership':{ ownershipEnabled:() => true, shopperOrders:async () => ({ status:'ok', body:{ order:found } }) },
    '../shopper':{ shopperSignIn:p => p, signedInShopper:async () => ({ sub:'s', sid:'s' }) },
    '../detail-types':{ readDetail },
    './order-detail':{ __esModule:true, default:({ order, detail }) => React.createElement('p', null, 'DETAIL ' + order.display_id + ' ' + detail.items.length) } })
  return renderToStaticMarkup(await Page({ params:Promise.resolve({ id:'order_1' }) }))
}

test('the page shows the detail for a full answer and the status card for a short one', async () => {
  assert.match(await page(order()), /DETAIL 1007 2/)
  const short = await page({ display_id:5, total:'10', currency_code:'php', status:'pending', state:{ key:'preparing', label:'Preparing', next:'' } })
  assert.match(short, /<h2>Preparing<\/h2>/); assert.doesNotMatch(short, /DETAIL/)
  // No readable items means no detail: zero amounts are never shown in place of missing ones.
  for (const items of [null, [], [{}]]) assert.doesNotMatch(await page(order({ items })), /DETAIL/)
})

test('a cancelled or refunded order does not promise tracking, but still shows numbers it has', () => {
  for (const key of ['cancelled', 'refunded', 'partly_refunded']) {
    const state = { key, label:key, next:'' }
    assert.doesNotMatch(words({ state, tracking:[] }), /No tracking yet/, key)
    assert.match(words({ state }), /Tracking number: SAMPLE123/, key)
  }
  assert.match(words({ tracking:[] }), /No tracking yet/)
})
