// CR1 · signed-in cart review. A signed-in shopper with an ordinary editable cart gets Review cart; /store/cart/review shows
// that same cart read-only (variants, quantities, line totals, subtotal) with Edit cart back. It uses the cart page's own
// readers and refusals: guests, simulation checkout and every protected state show no lines there and write nothing.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement

class StoreFailure extends Error { constructor(status) { super('store'); this.status = status } }
const line = (id, title, variant, quantity, total) => ({ id, title, variant_title:variant, variant_sku:id, quantity, total })
// The owner's dark example: 5 Cable keepers and 1 Pen rest, PHP 1,240.
const two = [line('line_cable', 'Cable keeper', 'Natural ash', 5, 950), line('line_pen', 'Pen rest', 'Walnut finish', 1, 290)]

async function render(file, { email = null, simulation = false, items = two, session = { phase:'open', cartId:'cart_1' },
  read, buyer, active = true, cartError, expired = false, currency = 'php' } = {}) {
  const calls = { email:0, cart:0 }
  const component = name => () => h('i', { 'data-stub':name })
  const money = (amount, currency) => new Intl.NumberFormat('en-PH', { style:'currency', currency, currencyDisplay:'code' }).format(amount)
  const cart = { id:'cart_1', currency_code:currency, completed_at:null, items, item_subtotal:items.reduce((sum, item) => sum + item.total, 0) }
  const stubs = {
    'react/jsx-runtime':load('react/jsx-runtime'),
    'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) },
    'next/image':{ __esModule:true, default:() => null },
    '../../components/action-icon':{ __esModule:true, default:() => null },
    '../../../components/action-icon':{ __esModule:true, default:() => null },
    '../checkout-mode':{ isSimulationCheckout:() => simulation },
    '../../checkout-mode':{ isSimulationCheckout:() => simulation },
    '../order-totals':{ __esModule:true, default:component('order-totals') },
    './line-stock':{ lineStock:async () => undefined }, './save-for-later':{ __esModule:true, default:() => null }, // no unavailable lines here (b-line-unavailable.test.mjs)
    '../price-change':{ currentPrices:async () => ({}), priceChanges:() => [] }, './price-change':{ currentPrices:async () => ({}), priceChanges:() => [] },
    '../catalog':{}, '../../catalog':{},
    '../product-image':{ CartThumbnail:component('thumb') },
    '../../product-image':{ CartThumbnail:component('thumb') },
    '../pending-button':{ __esModule:true, default:({ children }) => h('button', null, children) },
    '../../pending-button':{ __esModule:true, default:({ children }) => h('button', null, children) },
  }
  const shared = {
    'cart-native':{ isStoreCurrency:value => value === 'php' || value === 'usd', money, StoreFailure },
    'buyer-session':{ buyerForCart:async () => { if (buyer) throw buyer; return undefined },
      getSessionCart:async () => { calls.cart++; if (cartError) throw cartError; return cart }, signInPath:next => '/store/account/sign-in?next=' + encodeURIComponent(next) },
    'session':{ readSession:async () => { if (read) throw read; return { session, token:'t', expired } }, browserSessionActive:async () => active },
    'account/identity':{ shopperEmail:async () => { calls.email++; return email } },
  }
  for (const [name, value] of Object.entries(shared)) { stubs['../' + name] = value; stubs['../../' + name] = value }
  const source = readFileSync(new URL('src/app/store/' + file, storefront), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    assert.ok(id in stubs, 'unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  const html = renderToStaticMarkup(await loaded.exports.default({ searchParams:Promise.resolve({}) }))
  const words = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return { html, words, calls, module:loaded.exports }
}
const cartPage = options => render('cart/page.tsx', options)
const reviewPage = options => render('cart/review/page.tsx', options)
const open = account => ({ phase:'open', cartId:'cart_1', account })
const signedIn = { email:'buyer@example.test' }
const reviewLinks = html => [...html.matchAll(/<a [^>]*href="\/store\/cart\/review"[^>]*>/g)]

test('cart: a signed-in ordinary cart offers one Review cart link to the review page', async () => {
  for (const [name, session] of [['never linked', open(undefined)], ['linked', open({ state:'linked' })]]) {
    const { html } = await cartPage({ ...signedIn, session })
    assert.equal(reviewLinks(html).length, 1, name)
    assert.match(html, /<a class="action" href="\/store\/cart\/review">Review cart<\/a>/, name)
    assert.doesNotMatch(html, /Continue to your account|Sign in or create an account/, name)
  }
})

test('cart: no Review cart for guests, simulation, an empty cart, a recorded conflict or refusal, or an unconfirmed pointer', async () => {
  const cases = [
    ['guest', {}],
    ['simulation', { ...signedIn, simulation:true }],
    ['empty', { ...signedIn, items:[] }],
    ['conflict', { ...signedIn, session:open({ state:'conflict' }) }],
    ['denied', { ...signedIn, session:open({ state:'denied' }) }],
    ['unconfirmed pointer', { ...signedIn, session:open({ cartLookup:'unavailable' }) }],
  ]
  for (const [name, options] of cases) assert.equal(reviewLinks((await cartPage(options)).html).length, 0, name)
})

test('review: the signed-in cart, read-only, with every line, quantity, line total and the subtotal, and Edit cart', async () => {
  const { html, words, calls } = await reviewPage(signedIn)
  assert.equal(calls.cart, 1)
  assert.match(html, /<h1>Review your cart<\/h1>/)
  for (const [title, variant, quantity, total] of [['Cable keeper', 'Natural ash', 5, 'PHP 950.00'], ['Pen rest', 'Walnut finish', 1, 'PHP 290.00']]) {
    assert.match(words, new RegExp(`${title} ${variant} Quantity ${quantity} ${total}`))
  }
  assert.match(words, /6 items in 2 lines/)
  assert.match(words, /Item subtotal PHP 1,240\.00/)
  assert.match(html, /<a class="action" href="\/store\/cart">Edit cart<\/a>/)
  assert.match(words, /No payment is taken\./)
  assert.doesNotMatch(html, /<form|<button|<input/, 'review changes nothing')
  assert.doesNotMatch(words, /checkout|shipping|payment method|pay now|place order|saved|buyer@/i)
})

test('review: one of each reads singular', async () => {
  const { words } = await reviewPage({ ...signedIn, items:[line('line_cable', 'Cable keeper', 'Natural ash', 1, 190)] })
  assert.match(words, /1 item in 1 line/)
})

test('review: a signed-out visitor sees no lines, and the cart is not read', async () => {
  const { html, words, calls } = await reviewPage()
  assert.equal(calls.cart, 0)
  assert.match(html, /<h1>Sign in to review your cart<\/h1>/)
  assert.match(html, /href="\/store\/cart"/)
  assert.doesNotMatch(words, /Cable keeper|Pen rest|PHP/)
})

test('review: simulation checkout keeps its own cart and checkout path; review shows no lines and asks no one', async () => {
  const { html, words, calls } = await reviewPage({ ...signedIn, simulation:true })
  assert.deepEqual(calls, { email:0, cart:0 })
  assert.match(html, /href="\/store\/cart"/)
  assert.doesNotMatch(words, /Cable keeper|PHP/)
})

test('review: protected, recovery and failed states show no lines, no form, and point somewhere real', async () => {
  const cases = [
    ['session read fails', { read:new Error('redis') }, /Cart temporarily unavailable/, '/store/cart/review'],
    ['retrieved on another device', { session:{ phase:'open', account:{ retrieved:true } } }, /Saved to your account/, '/store/account/saved-cart'],
    ['adopted', { cartError:new StoreFailure(403) }, /Saved to your account/, '/store/account/saved-cart'],
    ['unconfirmed pointer', { session:open({ cartLookup:'unavailable' }) }, /We couldn’t verify this cart/, '/store/account/saved-cart'],
    ['unconfirmed without pointer', { session:{ phase:'open', account:{ cartLookup:'unavailable' } } }, /We couldn’t verify this cart/, '/store/account/saved-cart'],
    ['conflict', { session:open({ state:'conflict' }) }, /There’s an issue with this cart/, '/store/account/saved-cart'],
    ['denied', { session:open({ state:'denied' }) }, /There’s an issue with this cart/, '/store/account/saved-cart'],
    ['supplier buyer signed out', { buyer:new StoreFailure(401) }, /Sign in to view your cart/, '/store/account/sign-in?next=%2Fstore%2Fcart'],
    ['buyer read fails', { buyer:new Error('x') }, /Cart temporarily unavailable/, '/store/cart/review'],
    ['private session ended', { active:false, session:open({ state:'linked' }) }, /Cart unavailable/, '/store/cart'],
    ['order placed', { session:{ phase:'complete', cartId:'cart_1' } }, /Order placed/, '/store/confirmation'],
    ['order pending', { session:{ phase:'completing', cartId:'cart_1' } }, /Order status pending/, '/store/checkout'],
    ['expired', { expired:true }, /Cart unavailable/, '/store/cart'],
    ['gone', { cartError:new StoreFailure(404) }, /Cart unavailable/, '/store/cart'],
    ['cart read fails', { cartError:new Error('x') }, /Cart temporarily unavailable/, '/store/cart/review'],
    ['no cart', { session:{ phase:'open' } }, /Your cart is empty/, '/store'],
    ['empty', { items:[] }, /Your cart is empty/, '/store'],
  ]
  for (const [name, options, heading, href] of cases) {
    const { html, words } = await reviewPage({ ...signedIn, ...options })
    assert.match(words, heading, name)
    assert.ok(html.includes(`href="${href.replace(/&/g, '&amp;')}"`), `${name}: ${href}`)
    assert.doesNotMatch(html, /<form|<button|<input/, name)
    assert.doesNotMatch(words, /Cable keeper|Pen rest|Item subtotal/, name)
  }
})

test('review: an unsupported currency shows no totals', async () => {
  const { html, words } = await reviewPage({ ...signedIn, currency:'eur' })
  assert.match(words, /Cart currency unavailable/)
  assert.match(html, /href="\/store\/cart\/review"/)
  assert.doesNotMatch(words, /Cable keeper|Item subtotal/)
})

test('review source: read-only, uncached, unindexed, and built from the cart page readers only', () => {
  const dir = new URL('src/app/store/cart/review/', storefront)
  const files = readdirSync(dir)
  assert.deepEqual(files.sort(), ['page.tsx'])
  const source = readFileSync(new URL('page.tsx', dir), 'utf8')
  assert.match(source, /export const dynamic = 'force-dynamic'/)
  assert.match(source, /robots: \{ index: false, follow: false \}/)
  for (const write of ['saveSession', 'withSessionLock', 'clearSession', 'createSession', "'use server'", 'fetch(']) {
    assert.ok(!source.includes(write), write)
  }
  // B2: the one form confirms a changed price, because the account flow ends here. The page itself still writes nothing.
  assert.equal(source.split('method="post"').length - 1, 1)
  assert.equal(source.split('/store/cart/action').length - 1, 1)
  assert.match(source, /name="action" value="accept-prices"/)
  for (const reader of ["from '../../session'", "from '../../buyer-session'", "from '../../account/identity'", "from '../../cart-native'"]) assert.ok(source.includes(reader), reader)
})
