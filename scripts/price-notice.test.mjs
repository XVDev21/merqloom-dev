// B2: a price that changed since a line was added is shown on that line, and the forward step asks once. Offline.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const need = createRequire(new URL('package.json', storefront))
const ts = need('typescript'), React = need('react'), { renderToStaticMarkup } = need('react-dom/server')
const h = React.createElement
class StoreFailure extends Error {}

function compile(file, stubs) {
  const js = ts.transpileModule(readFileSync(new URL('src/app/store/' + file, storefront), 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const m = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    assert.ok(id in stubs, 'unexpected import ' + id)
    return stubs[id]
  }, m, m.exports)
  return m.exports
}

const line = (id, unit, added) => ({ id, title:id, variant_title:'Natural', variant_sku:id, quantity:1, total:unit, unit_price:unit,
  product_handle:'h-' + id, variant_id:'variant_' + id,
  metadata:added === undefined ? {} : { merqloom_added_price:String(added), merqloom_added_currency:'php' } })
const changed = [line('up', 220, 190), line('down', 150, 180), line('same', 90, 90), line('old', 70)]
const unchanged = [line('same', 90, 90), line('old', 70)]

async function render(file, { items = changed, email = 'buyer@example.test', simulation = false, search = {}, state, current = {}, asked = [] } = {}) {
  const component = () => null
  const cart = { id:'cart_1', currency_code:'php', completed_at:null, items, item_subtotal:items.reduce((sum, item) => sum + item.total, 0) }
  const stubs = { 'react/jsx-runtime':need('react/jsx-runtime'), 'next/link':{ __esModule:true, default:({ prefetch:_, ...p }) => h('a', p) },
    'next/image':{ __esModule:true, default:component }, '../order-totals':{ __esModule:true, default:component },
    '../pending-button':{ __esModule:true, default:({ children }) => h('button', null, children) } }
  const shared = { 'checkout-mode':{ isSimulationCheckout:() => simulation }, 'product-image':{ CartThumbnail:component },
    'cart-native':{ isStoreCurrency:() => true, money:(amount, currency) => currency.toUpperCase() + ' ' + amount.toFixed(2), StoreFailure },
    'buyer-session':{ buyerForCart:async () => undefined, getSessionCart:async () => cart, signInPath:next => next },
    session:{ readSession:async () => ({ session:{ phase:'open', cartId:'cart_1', account:state && { state } }, token:'t' }), browserSessionActive:async () => true },
    'account/identity':{ shopperEmail:async () => email } }
  shared.catalog = { getProduct:async handle => { asked.push(handle); const item = items.find(found => found.product_handle === handle)
    return { variants:[{ id:item.variant_id, calculated_price:{ currency_code:'php', calculated_amount:current[item.id] ?? item.unit_price } }] } } }
  for (const [name, value] of Object.entries(shared)) { stubs['../' + name] = value; stubs['../../' + name] = value }
  for (const path of ['../../components/action-icon', '../../../components/action-icon']) stubs[path] = { __esModule:true, default:component }
  stubs['../../pending-button'] = stubs['../pending-button']
  stubs['./price-change'] = stubs['../price-change'] = compile('cart/price-change.ts', {})
  stubs['./line-stock'] = { lineStock:async () => undefined } // no unavailable lines here (b-line-unavailable.test.mjs)
  stubs['./save-for-later'] = { __esModule:true, default:() => null }
  return renderToStaticMarkup(await compile(file, stubs).default({ searchParams:Promise.resolve(search) }))
}
const cartPage = options => render('cart/page.tsx', options)
const reviewPage = options => render('cart/review/page.tsx', options)
const lines = html => [...html.matchAll(/<li[ >][\s\S]*?<\/li>/g)].map(found => found[0])

test('each changed line, up or down, says from what to what on that line only', async () => {
  for (const page of [cartPage, reviewPage]) {
    const [up, down, same, old] = lines(await page())
    assert.match(up, /Price changed from PHP 190\.00 to PHP 220\.00/)
    assert.match(down, /Price changed from PHP 180\.00 to PHP 150\.00/)
    for (const item of [same, old]) assert.doesNotMatch(item, /Price changed/)
  }
})

const forward = [
  ['signed in', {}, '/store/cart/review', /Review cart</],
  ['guest', { email:null }, '/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview', /Continue to your account</],
  ['simulation', { email:null, simulation:true }, '/store/checkout', /Continue to checkout</],
]

test('a changed cart replaces the forward link with one form that goes to the same place', async () => {
  for (const [name, options, next, link] of forward) {
    const html = await cartPage(options)
    assert.doesNotMatch(html, link, name)
    assert.equal((html.match(/name="action" value="accept-prices"/g) ?? []).length, 1, name)
    const form = [...html.matchAll(/<form[\s\S]*?<\/form>/g)].map(found => found[0]).find(found => found.includes('accept-prices'))
    assert.match(form, /action="\/store\/cart\/action" method="post"/, name)
    assert.match(form, new RegExp(`name="next" value="${next.replace(/[?]/g, '\\?')}"`), name)
    assert.match(form, /Prices changed since you added these items\. Totals are updated\.[\s\S]*<button[^>]*>Review changes and continue</, name)
  }
})

test('an unchanged cart keeps its link and says nothing about prices', async () => {
  for (const [name, options, , link] of forward) {
    const html = await cartPage({ ...options, items:unchanged })
    assert.match(html, link, name)
    assert.doesNotMatch(html, /accept-prices|Price changed|Prices changed/, name)
  }
})

test('a cart with an issue gets no way forward, changed or not', async () => {
  assert.doesNotMatch(await cartPage({ state:'conflict' }), /accept-prices/)
})

test('the confirmation is stated once the change is accepted, never while a line still differs', async () => {
  assert.match(await cartPage({ items:unchanged, search:{ notice:'prices' } }), /role="status"[^>]*>Prices confirmed\./)
  assert.doesNotMatch(await cartPage({ search:{ notice:'prices' } }), /Prices confirmed/)
  assert.doesNotMatch(await cartPage({ items:unchanged }), /Prices confirmed/)
})

test('the confirmation carries exactly the prices that were shown', async () => {
  const html = await cartPage()
  assert.match(html, /name="prices" value="down=150;up=220"/)
})

test('a catalog change on an untouched line is shown, and totals are not claimed to be updated yet', async () => {
  const asked = []
  const html = await cartPage({ items:unchanged, current:{ same:95 }, asked })
  assert.deepEqual(asked, ['h-same', 'h-old'])
  assert.match(lines(html)[0], /Price changed from PHP 90\.00 to PHP 95\.00/)
  assert.match(html, /name="prices" value="same=95"/)
  assert.match(html, /Prices changed since you added these items\. Confirm to update your totals\./)
  assert.doesNotMatch(html, /Totals are updated/)
  assert.match(lines(await reviewPage({ items:unchanged, current:{ same:95 } }))[0], /to PHP 95\.00/)
})

test('a refused confirmation says the prices changed again', async () => {
  assert.match(await cartPage({ search:{ error:'prices' } }), /role="alert"[^>]*>Prices changed again\. Check the new prices, then confirm\./)
})

test('the review page states a confirmation too, never while a line still differs', async () => {
  assert.match(await reviewPage({ items:unchanged, search:{ notice:'prices' } }), /role="status"[^>]*>Prices confirmed\./)
  assert.doesNotMatch(await reviewPage({ search:{ notice:'prices' } }), /Prices confirmed/)
  assert.doesNotMatch(await reviewPage({ items:unchanged }), /Prices confirmed/)
})

test('the review page can confirm a change and returns to itself; unchanged it has no form', async () => {
  const html = await reviewPage()
  assert.match(html, /<form[^>]*action="\/store\/cart\/action" method="post"/)
  assert.match(html, /name="action" value="accept-prices"/); assert.match(html, /name="next" value="\/store\/cart\/review"/)
  assert.match(html, /name="prices" value="down=150;up=220"/)
  assert.match(html, /Totals are updated\.[\s\S]*<button[^>]*>Review changes and continue</)
  assert.match(await reviewPage({ items:unchanged, current:{ same:95 } }), /Confirm to update your totals\./)
  assert.doesNotMatch(await reviewPage({ items:unchanged }), /<form|<button|accept-prices/)
})

test('on review, Edit cart is outlined only when there is a change to confirm', async () => {
  const edit = html => html.match(/<a [^>]*href="\/store\/cart"[^>]*>(?:<[^>]*>)*Edit cart/)[0]
  assert.match(edit(await reviewPage()), /class="action outline"/)
  assert.match(edit(await reviewPage({ items:unchanged })), /class="action"/)
})
