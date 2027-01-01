// DX-LIGHT · the cart summary for a signed-in buyer. It drops the account hand-off they have already done and shows what is in
// the cart. Guests, simulation checkout and the protected states read as before. The sign-in signal is the header's, and it
// only chooses the words: nothing here grants or checks access.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement

class StoreFailure extends Error { constructor(status) { super('store'); this.status = status } }
const line = (id, quantity, total) => ({ id, title:'Desk tray', variant_title:id, variant_sku:id, quantity, total })

async function cartPage({ email = null, simulation = false, items = [line('walnut', 3, 1710), line('birch', 1, 570)],
  session = { phase:'open', cartId:'cart_1' } } = {}) {
  let asked = 0
  const component = name => () => h('i', { 'data-stub':name })
  const money = (amount, currency) => new Intl.NumberFormat('en-PH', { style:'currency', currency, currencyDisplay:'code' }).format(amount)
  const cart = { id:'cart_1', currency_code:'php', completed_at:null, items, item_subtotal:items.reduce((sum, item) => sum + item.total, 0) }
  const stubs = {
    'react/jsx-runtime':load('react/jsx-runtime'),
    'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) },
    'next/image':{ __esModule:true, default:() => null },
    '../../components/action-icon':{ __esModule:true, default:() => null },
    '../checkout-mode':{ isSimulationCheckout:() => simulation },
    '../order-totals':{ __esModule:true, default:component('order-totals') },
    '../product-image':{ CartThumbnail:component('thumb') },
    '../pending-button':{ __esModule:true, default:({ children }) => h('button', null, children) },
    '../cart-native':{ isStoreCurrency:() => true, money, StoreFailure },
    './line-stock':{ lineStock:async () => undefined }, './save-for-later':{ __esModule:true, default:() => null }, // no unavailable lines here (b-line-unavailable.test.mjs)
    '../price-change':{ currentPrices:async () => ({}), priceChanges:() => [] }, './price-change':{ currentPrices:async () => ({}), priceChanges:() => [] },
    '../catalog':{}, '../../catalog':{},
    '../buyer-session':{ buyerForCart:async () => undefined, getSessionCart:async () => cart, signInPath:() => '/sign-in' },
    '../session':{ readSession:async () => ({ session, token:'t' }), browserSessionActive:async () => true },
    '../account/identity':{ shopperEmail:async () => { asked++; return email } },
  }
  const source = readFileSync(new URL('src/app/store/cart/page.tsx', storefront), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    assert.ok(id in stubs, 'unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  const html = renderToStaticMarkup(await loaded.exports.default({ searchParams:Promise.resolve({}) }))
  const aside = /<aside[^>]*>([\s\S]*?)<\/aside>/.exec(html)?.[1] ?? ''
  const words = aside.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return { html, aside, words, asked }
}

test('signed in: the account hand-off is gone and the summary says what is in the cart', async () => {
  const { html, aside, words } = await cartPage({ email:'buyer@example.test' })
  assert.doesNotMatch(html, /Continue to your account|Sign in or create an account|href="\/store\/account(?:\/saved-cart)?"/)
  assert.match(aside, /<a class="action" href="\/store\/cart\/review">Review cart<\/a>/)
  assert.equal([...aside.matchAll(/<a |<button|<form/g)].length, 1)
  assert.equal(words, 'Cart summary 4 items in 2 lines Item subtotal PHP 2,280.00 Review cart You can change quantities here. No payment is taken.')
  assert.match(aside, /<p class="summaryCount">4 items in 2 lines<\/p>/)
  assert.doesNotMatch(words, /\b(saved|order|checkout|shipping|tax|total)\b|buyer@/i)
  assert.match(html, /href="\/store">Continue browsing/)
})

test('signed in: one of each is singular', async () => {
  const { words } = await cartPage({ email:'buyer@example.test', items:[line('walnut', 1, 570)] })
  assert.match(words, /\b1 item in 1 line\b/)
})

test('guests, and a merchant who is not signed in as a buyer, keep the sign-in step', async () => {
  const { aside, words, asked } = await cartPage()
  assert.equal(asked, 1)
  // SETTINGS: account mode signs the guest in and returns to the read-only review of the signed-in cart.
  assert.match(aside, /<a class="action" href="\/store\/account\/auth\/login\?returnTo=%2Fstore%2Fcart%2Freview">Continue to your account<\/a>/)
  assert.equal(words, 'Cart summary Item subtotal PHP 2,280.00 Continue to your account Sign in or create an account to review this cart. No payment is taken.')
})

test('simulation checkout is unchanged, signed in or not, and never asks who is signed in', async () => {
  const { aside, asked } = await cartPage({ simulation:true, email:'buyer@example.test' })
  assert.equal(asked, 0)
  assert.match(aside, /<h2>Order summary<\/h2><i data-stub="order-totals"><\/i><a class="action" href="\/store\/checkout">Continue to checkout<\/a>/)
  assert.doesNotMatch(aside, /<p/)
})

test('empty and protected states do not ask who is signed in', async () => {
  for (const [name, options] of [['empty', { items:[] }], ['complete', { session:{ phase:'complete', cartId:'cart_1' } }],
    ['completing', { session:{ phase:'completing', cartId:'cart_1' } }], ['retrieved', { session:{ phase:'open', account:{ retrieved:true } } }]]) {
    const { asked } = await cartPage({ ...options, email:'buyer@example.test' })
    assert.equal(asked, 0, name)
  }
})

// Signed in from the header, or after a sign-in that could not link: the cart is still a local one. The summary neither
// sends them to the account nor says anything is stored or linked there; the header menu keeps "Your account".
const open = account => ({ phase:'open', cartId:'cart_1', account })
test('signed in with a cart that is not linked to the account: no hand-off and no storage claim', async () => {
  for (const [name, account] of [['never linked', undefined], ['linked', { state:'linked' }]]) {
    const { html, words } = await cartPage({ email:'buyer@example.test', session:open(account) })
    assert.doesNotMatch(html, /Continue to your account|Sign in or create an account|Review cart issue|href="\/store\/account(?:\/saved-cart)?"/, name)
    assert.match(words, /You can change quantities here\. No payment is taken\./, name)
    assert.doesNotMatch(words, /saved|linked|your account|issue/i, name)
  }
})

// The sign-in recorded a conflict or a refusal that only the account page explains. The cart says no more than that there
// is something to review, and reads the record without using anything up.
test('signed in after a conflict or refusal: one neutral line and a compact link to review it', async () => {
  for (const state of ['conflict', 'denied']) {
    const { aside, words } = await cartPage({ email:'buyer@example.test', session:open({ state }) })
    assert.match(aside, /<p class="summaryIssue">There’s an issue with this cart\. <a href="\/store\/account\/saved-cart">Review cart issue<\/a><\/p>/, state)
    assert.equal([...aside.matchAll(/<a /g)].length, 1, state)
    assert.doesNotMatch(aside, /<button|<form|class="action"/, state)
    assert.doesNotMatch(words, /Continue to your account|sign in|saved|linked|conflict|denied|refused|buyer@/i, state)
    assert.match(words, /4 items in 2 lines/, state)
  }
})

test('the review link needs a signed-in shopper and the ordinary summary', async () => {
  for (const state of ['conflict', 'denied']) {
    assert.doesNotMatch((await cartPage({ session:open({ state }) })).html, /Review cart issue/, 'signed out: ' + state)
    assert.doesNotMatch((await cartPage({ email:'buyer@example.test', simulation:true, session:open({ state }) })).html, /Review cart issue/, state)
    assert.doesNotMatch((await cartPage({ email:'buyer@example.test', items:[], session:open({ state }) })).html, /Review cart issue/, state)
  }
})

test('retrieved and unverified carts keep their explicit way to the account, signed in', async () => {
  for (const [name, session] of [['retrieved', { phase:'open', account:{ retrieved:true } }],
    ['unverified', { phase:'open', account:{ cartLookup:'unavailable' } }]]) {
    const { html } = await cartPage({ email:'buyer@example.test', session })
    assert.match(html, /<a href="\/store\/account\/saved-cart">Go to your account<\/a>/, name)
  }
})
