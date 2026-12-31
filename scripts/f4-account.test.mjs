// F4 (U): what the account, cart and checkout pages show for a cart saved on another device, or one that cannot be verified.
// Offline: the real pages and entry panel; the saved-cart view, session and store calls are stand-ins.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToReadableStream } = load('react-dom/server')
const h = React.createElement
const found = path => ['.ts', '.tsx'].map(end => path + end).find(file => existsSync(new URL('src/' + file, storefront)))

function compile(path, stubs) {
  const js = ts.transpileModule(readFileSync(new URL('src/' + path, storefront), 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id === 'react') return React
    if (id === 'react/jsx-runtime') return load(id)
    if (id in stubs) return stubs[id]
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    const target = found(normalize(join(dirname(path), id)))
    assert.ok(target, `${path}: no stand-in for ${id}`)
    return compile(target, stubs)
  }, loaded, loaded.exports)
  return loaded.exports
}

class StoreFailure extends Error { constructor(status) { super('store'); this.status = status } }
class Redirect extends Error { constructor(to) { super('redirect'); this.to = to } }
const line = { id:'item_1', title:'Desk tray', variant_title:'Walnut', variant_sku:'x', quantity:2, total:104000 }
const cart = { id:'cart_1', currency_code:'php', completed_at:null, items:[line], item_subtotal:104000 }
const link = extra => ({ subject:'sub', signIn:'sid', state:'linked', customerId:'cus_1', ...extra })

const common = {
  'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) },
  'next/image':{ __esModule:true, default:() => null },
  '../pending-button':{ __esModule:true, default:({ children }) => h('button', null, children) },
  './price-change':{ currentPrices:async () => ({}), priceChanges:() => [] }, '../catalog':{},
  '../cart-native':{ isStoreCurrency:() => true, money:amount => 'PHP ' + amount / 100, StoreFailure },
}
// The cart summary is an async server component, so the streaming renderer is used and awaited in full.
const html = async element => {
  const stream = await renderToReadableStream(await element)
  await stream.allReady
  return (await new Response(stream).text()).replace(/&#x27;/g, "'").replace(/<!-- -->/g, '')
}

// --- saved-cart page (SETTINGS: the account page's protected views, at /store/account/saved-cart) ---
async function account({ simulation = false, proof = true, view = null, session = { phase:'open', account:link() }, checked = { cart }, signedIn = true } = {}) {
  const calls = []
  const stubs = {
    ...common,
    '../checkout-mode':{ isSimulationCheckout:() => simulation },
    '../product-image':{ CartThumbnail:() => null },
    // C1-EDIT-1: the editable-cart panel has its own tests; here the view answers that the cart is not editable.
    './cart-edit-panel':{ __esModule:true, default:() => null },
    './auth0':{ buyerAuth:() => ({ getSession:async () => signedIn ? ({ user:{ sub:'sub', email:'owner@example.test' }, internal:{ sid:'sid', createdAt:1 } }) : null }),
      buyerRoutes:{ login:'/login', logout:'/logout' }, socialConnections:() => ({}) },
    'next/navigation':{ redirect:to => { throw new Redirect(to) } },
    './ownership':{ ownershipEnabled:() => proof, buyerAccountExpired:async () => false, buyerRevoke:async () => {}, buyerRevoked:async () => false,
      buyerSubject:sub => sub, ownerCartEditView:async () => null, ownedCartState:async () => { calls.push('ownedCart'); return checked },
      savedCartView:async () => { calls.push('savedCartView'); return view }, cartLookupPath:'/store/account/cart-lookup' },
    '../session':{ readSession:async () => ({ token:'t', session }), saveSession:async () => {}, disconnectSession:async () => {} },
    '../buyer-session':{ getSessionCart:async () => { calls.push('guestRead'); return cart } },
  }
  const page = compile('app/store/account/saved-cart.tsx', stubs).default
  try { return { out:await html(page({ searchParams:Promise.resolve({}) })), calls } } catch (error) {
    if (error instanceof Redirect) return { to:error.to, calls }
    throw error
  }
}
const unverified = /We couldn't load your saved cart right now\./
const retryForm = /<form[^>]*(method="post"[^>]*action="\/store\/account\/cart-lookup"|action="\/store\/account\/cart-lookup"[^>]*method="post")[^>]*><button[^>]*>Try again/

test('account: a saved cart shows its lines and says it is the saved one', async () => {
  const { out, calls } = await account({ view:{ kind:'saved', cart } })
  assert.match(out, /data-saved-cart="saved"/)
  assert.match(out, /This is the cart saved to your account\./)
  assert.match(out, /Desk tray/)
  assert.doesNotMatch(out, /Prices were checked again|Edit cart|Try again/)
  assert.deepEqual(calls, ['savedCartView'])
})

test('account: no saved cart is said plainly, with no summary and no guest read', async () => {
  const { out, calls } = await account({ view:{ kind:'none' } })
  assert.match(out, /data-saved-cart="none"/)
  assert.match(out, /Your account has no saved cart\./)
  assert.doesNotMatch(out, /Desk tray|Your cart is empty|Try again/)
  assert.deepEqual(calls, ['savedCartView'])
})

test('account: an unverified saved cart offers a no-script retry and never the guest summary', async () => {
  const session = { phase:'open', cartId:'cart_1', account:link({ cartLookup:'unavailable' }) }
  const { out, calls } = await account({ view:{ kind:'unavailable' }, session })
  assert.match(out, /data-saved-cart="unavailable"/)
  assert.match(out, unverified)
  assert.match(out, retryForm)
  assert.match(out, /Sign out/)
  assert.doesNotMatch(out, /Desk tray|Your cart is empty|saved to your account/)
  assert.deepEqual(calls, ['savedCartView'])
})

// SETTINGS: the signed-out view is the account page's; saved cart sends a revoked sign-in there on the first render.
test('saved cart: a revoked answer goes to the account page on the first render, with no identity or cart', async () => {
  const { to, out, calls } = await account({ view:{ kind:'revoked' } })
  assert.equal(to, '/store/account')
  assert.equal(out, undefined)
  assert.deepEqual(calls, ['savedCartView'])
})

test('account: outside retrieval the ownership check still decides', async () => {
  const { out, calls } = await account()
  assert.match(out, /Desk tray/)
  assert.doesNotMatch(out, /data-saved-cart/)
  assert.deepEqual(calls, ['savedCartView', 'ownedCart'])
})

test('account: a refused ownership check stays the denied view, not a saved-cart state', async () => {
  const { out } = await account({ checked:'refused' })
  assert.match(out, /This account view is not available/)
  assert.match(out, /Sign out/)
  assert.doesNotMatch(out, /data-saved-cart|owner@example\.test|Desk tray|no saved cart/)
})

// --- cart page ---
async function cartPage({ session, search = {}, read = async () => cart }) {
  const calls = []
  const stubs = {
    ...common,
    '../checkout-mode':{ isSimulationCheckout:() => false },
    '../account/identity':{ shopperEmail:async () => null }, // DX-LIGHT: the cart summary asks who is signed in; these cases are a guest
    '../order-totals':{ __esModule:true, default:() => null },
    '../product-image':{ CartThumbnail:() => null },
    '../buyer-session':{ buyerForCart:async () => { calls.push('buyer') }, getSessionCart:async () => { calls.push('cartRead'); return read() }, signInPath:() => '/sign-in' },
    '../session':{ readSession:async () => ({ session, token:'t' }), browserSessionActive:async () => true },
  }
  const page = compile('app/store/cart/page.tsx', stubs).default
  return { out:await html(page({ searchParams:Promise.resolve(search) })), calls }
}
const refused = async () => { throw new StoreFailure(403) }
function assertRecovery(out) {
  assert.match(out, /class="message cartRecovery"/, 'the screen opts in to enlarged-text wrapping')
  assert.match(out, /<h1>Cart temporarily unavailable<\/h1>/)
  assert.match(out, /We couldn’t verify this cart\. Go to your account to try again\./)
  assert.match(out, /href="\/store\/account\/saved-cart"[^>]*>Go to your account/)
  assert.doesNotMatch(out, /saved to your account|Desk tray|Your cart is empty|<form|owner@/i)
}

test('cart: a retrieved cart is announced as saved without any native read', async () => {
  const { out, calls } = await cartPage({ session:{ phase:'open', cartId:'cart_1', account:link({ retrieved:true }) } })
  assert.match(out, /This cart is saved to your account\./)
  assert.match(out, /href="\/store\/account\/saved-cart"/)
  assert.deepEqual(calls, [])
})

test('cart: an unverified pointer that is refused makes no saved claim, even from a stale form', async () => {
  const session = { phase:'open', cartId:'cart_1', account:link({ cartLookup:'unavailable' }) }
  for (const search of [{}, { error:'account' }]) assertRecovery((await cartPage({ session, search, read:refused })).out)
})

test('cart: a blocked Add with no pointer leads to the account retry, not an empty or saved cart', async () => {
  const session = { phase:'open', account:link({ cartLookup:'unavailable' }) }
  for (const search of [{}, { error:'account' }]) assertRecovery((await cartPage({ session, search })).out)
})

test('cart: a readable unverified guest cart stays usable and drops a stale account notice', async () => {
  const session = { phase:'open', cartId:'cart_1', account:link({ cartLookup:'unavailable' }) }
  const { out } = await cartPage({ session, search:{ error:'account' } })
  assert.match(out, /Desk tray/)
  assert.doesNotMatch(out, /saved to your account/)
})

test('cart: a confirmed none or an adopted cart keeps its own screen', async () => {
  const none = await cartPage({ session:{ phase:'open', account:link({ cartLookup:'none' }) } })
  assert.match(none.out, /Your cart is empty/)
  const adopted = await cartPage({ session:{ phase:'open', cartId:'cart_1', account:link({ adopted:true }) }, read:refused })
  assert.match(adopted.out, /This cart is saved to your account\./)
})

// --- checkout page ---
test('checkout: a retrieved cart goes to the account before any buyer or cart read', async () => {
  const calls = []
  const stubs = {
    ...common,
    'next/navigation':{ redirect:to => { throw new Redirect(to) } },
    '../cart-native':{ ...common['../cart-native'], checkoutCurrency:() => 'php' },
    '../buyer-session':{ buyerForCart:async () => { calls.push('buyer') }, getSessionCart:async () => { calls.push('cartRead'); return cart }, signInPath:() => '/sign-in' },
    '../session':{ readSession:async () => ({ token:'t', session:{ phase:'open', cartId:'cart_1', account:link({ retrieved:true }) } }), browserSessionActive:async () => true },
    '../checkout-mode':{ isSimulationCheckout:() => true },
    '../account/review-path':{ accountReviewPath:async () => { throw new Error('simulation checkout never asks for the review path') } },
    '../order-totals':{ __esModule:true, default:() => null }, '../receipt-lines':{ __esModule:true, default:() => null },
    './checkout-form':{ __esModule:true, default:() => null }, '../test-mode-notice':{ __esModule:true, default:() => null },
    './validation':{ checkoutFields:[] },
    // B2: the price-change guard (store/cart/price-change.ts); not reached before this redirect.
    '../catalog':{ getProduct:async () => { throw new Error('no product read before the account redirect') } },
    '../cart/price-change':{ priceGate:async () => { throw new Error('no price gate before the account redirect') } },
  }
  const page = compile('app/store/checkout/page.tsx', stubs).default
  await assert.rejects(() => page({ searchParams:Promise.resolve({}) }), error => error.to === '/store/account/saved-cart')
  assert.deepEqual(calls, [])
})

// SETTINGS: the ordinary shopper home moved to the settings page (Astra, U). The saved-cart route shows no ordinary cart.
test('saved cart: an ordinary direct sign-in goes to its cart, with nothing read or said here', async () => {
  for (const session of [{ phase:'open', cartId:cart.id }, { phase:'open' }]) {
    const { to, out, calls } = await account({ proof:false, session })
    assert.equal(to, '/store/cart')
    assert.equal(out, undefined)
    assert.deepEqual(calls, [])
  }
})

test('saved cart: a signed-out visitor goes to the account page, with no cart read and no disclosure', async () => {
  for (const [name, options] of [['direct', { proof:false, session:{ phase:'open', cartId:cart.id } }],
    ['proof, no link', { session:{ phase:'open', cartId:cart.id } }], ['proof, no session', { session:null }]]) {
    const { to, out, calls } = await account({ ...options, signedIn:false })
    assert.equal(to, '/store/account', name)
    assert.equal(out, undefined, name)
    assert.deepEqual(calls, [], name)
  }
})

test('saved cart: the source has no ordinary shopper home and no sign-in offer of its own', () => {
  const source = readFileSync(new URL('src/app/store/account/saved-cart.tsx', storefront), 'utf8')
  for (const gone of ['ShopperHome', 'Continue shopping', "entryView(auth ? 'signed-out'", 'socialConnections', 'mode=signup']) assert.ok(!source.includes(gone), gone)
  const route = readFileSync(new URL('src/app/store/account/saved-cart/page.tsx', storefront), 'utf8')
  assert.match(route, /export \{ default \} from '\.\.\/saved-cart'/)
  assert.match(route, /export const dynamic = 'force-dynamic'/)
  assert.match(route, /robots:\{index:false, follow:false\}/)
})

test('simulation keeps its existing account path without an unusable review link', async () => {
  const { out } = await account({ proof:false, simulation:true, session:{ phase:'open', cartId:cart.id } })
  assert.doesNotMatch(out, /href="\/store\/cart\/review"/)
  assert.match(out, /Edit cart/)
})
