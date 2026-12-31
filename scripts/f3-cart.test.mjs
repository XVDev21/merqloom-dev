// F3, narrowed (option A): with the proof-only cart transfer on, the backend refuses removal only for a protected cart. A cart
// with a customer offers no Remove, and a refused removal is answered without claiming the cart is lost. Guest carts and
// default installs keep Remove.
// Offline: the real cart page and action route; session and store calls are stand-ins.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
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
const line = { id:'item_1', title:'Desk tray', variant_title:'Walnut', variant_sku:'x', variant_id:'variant_1', product_handle:'desk-tray', quantity:2, total:104000 }

function world({ session = { phase:'open', cartId:'cart_1' }, items = [line], customer, refusal } = {}) {
  const calls = []
  const cart = { id:'cart_1', currency_code:'php', items, item_subtotal:104000, ...(customer && { customer:{ id:customer }, customer_id:customer }) }
  const component = () => null
  const stubs = {
    'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) },
    'next/image':{ __esModule:true, default:() => null },
    '../checkout-mode':{ isSimulationCheckout:() => false },
    '../account/identity':{ shopperEmail:async () => null }, // DX-LIGHT: the cart summary asks who is signed in; these cases are a guest
    '../order-totals':{ __esModule:true, default:component },
    // B2: price changes have their own tests (price-notice.test.mjs).
    './price-change':{ currentPrices:async () => ({}), priceChanges:() => [] }, '../catalog':{},
    '../product-image':{ CartThumbnail:component },
    '../pending-button':{ __esModule:true, default:({ children }) => h('button', null, children) },
    '../cart-native':{ isStoreCurrency:() => true, money:amount => 'PHP ' + amount / 100, StoreFailure },
    '../../cart-native':{ StoreFailure, createCart:async () => cart, native:async (path, body, method) => { calls.push(`${method} ${path}`); if (refusal && method === 'DELETE') throw new StoreFailure(refusal) } },
    '../buyer-session':{ buyerForCart:async () => undefined, getSessionCart:async () => cart, signInPath:() => '/sign-in' },
    '../../buyer-session':{ buyerForCart:async () => undefined, getSessionCart:async () => cart, signInPath:() => '/sign-in', checkCartOwner:value => value, readBuyer:async () => null },
    '../session':{ readSession:async () => ({ session, token:'t' }), browserSessionActive:async () => true },
    '../../session':{ readSession:async () => ({ session, token:'t' }), browserSessionActive:async () => true, clearSession:async () => {}, createSession:async () => ({}),
      saveSession:async () => { calls.push('saved') }, withSessionLock:async (_, work) => ({ busy:false, value:await work() }) },
    '../../body-limit':{ readCappedForm:async request => request.form },
    '../../form-security':{ sameOrigin:() => true, privateResponse:status => status, redirectForm:(_, to) => to },
    '../../catalog':{ isSupplierProofProduct:() => false, getProduct:async () => ({ metadata:{ source:'direct' }, variants:[{ id:'variant_1', manage_inventory:true, inventory_quantity:9 }] }) },
  }
  return { stubs, calls }
}

async function withProof(value, work) {
  const before = process.env.MERQLOOM_C1_CART_TRANSFER_PROOF
  if (value) process.env.MERQLOOM_C1_CART_TRANSFER_PROOF = value; else delete process.env.MERQLOOM_C1_CART_TRANSFER_PROOF
  try { return await work() } finally {
    if (before === undefined) delete process.env.MERQLOOM_C1_CART_TRANSFER_PROOF; else process.env.MERQLOOM_C1_CART_TRANSFER_PROOF = before
  }
}
const page = async (search = {}, options) => renderToStaticMarkup(await compile('app/store/cart/page.tsx', world(options).stubs).default({ searchParams:Promise.resolve(search) })).replace(/&#x27;/g, "'")
async function post(fields, options) {
  const { stubs, calls } = world(options)
  const to = await compile('app/store/cart/action/route.ts', stubs).POST({ form:new Map(Object.entries(fields)) })
  return { to, calls }
}
const remove = { action:'remove', line_id:'item_1' }
const owned = { customer:'cus_1' }

test('default install: the cart offers Remove and removal reaches the store', async () => {
  await withProof(undefined, async () => {
    const html = await page()
    assert.match(html, /value="remove"/)
    assert.doesNotMatch(html, /can’t be removed/)
    const { to, calls } = await post(remove)
    assert.equal(to, '/store/cart?notice=updated')
    assert.deepEqual(calls, ['DELETE carts/cart_1/line-items/item_1', 'saved'])
  })
})

test('proof profile, a cart with a customer: no Remove, a plain explanation, and the line, total and Update stay', async () => {
  await withProof('yes', async () => {
    const html = await page({}, owned)
    assert.doesNotMatch(html, /value="remove"|>Remove/)
    assert.match(html, /Items can’t be removed here\. You can change quantities\./)
    assert.match(html, /value="update"/)
    assert.match(html, /Desk tray/)
    assert.match(html, /PHP 1040/)
  })
})

test('proof profile, a cart with a customer: an older Remove form changes nothing and does not say the cart is gone', async () => {
  await withProof('yes', async () => {
    const { to, calls } = await post(remove, owned)
    assert.equal(to, '/store/cart?error=remove')
    assert.deepEqual(calls, [], 'no store request and no saved session')
    const html = await page({ error:'remove' }, owned)
    assert.match(html, /role="alert">Items can’t be removed from this cart\. Your cart has not changed\./)
    assert.doesNotMatch(html, /no longer available|Start a new cart/)
    assert.match(html, /Desk tray/)
  })
})

test('proof profile, a guest cart: Remove is offered and removal reaches the store', async () => {
  await withProof('yes', async () => {
    const html = await page()
    assert.match(html, /value="remove"/)
    assert.doesNotMatch(html, /can’t be removed/)
    const { to, calls } = await post(remove)
    assert.equal(to, '/store/cart?notice=updated')
    assert.deepEqual(calls, ['DELETE carts/cart_1/line-items/item_1', 'saved'])
  })
})

test('proof profile: a guest cart the backend protects (a transfer under way) is refused in plain words, not as lost', async () => {
  await withProof('yes', async () => {
    const { to, calls } = await post(remove, { refusal:404 })
    assert.equal(to, '/store/cart?error=remove')
    assert.deepEqual(calls, ['DELETE carts/cart_1/line-items/item_1'], 'nothing is saved')
    assert.equal((await post(remove, { refusal:503 })).to, '/store/cart?error=service')
  })
  await withProof(undefined, async () => assert.equal((await post(remove, { refusal:404 })).to, '/store/cart?error=expired'))
})

test('proof profile: quantity changes still reach the store', async () => {
  await withProof('yes', async () => {
    const { to, calls } = await post({ action:'update', line_id:'item_1', quantity:'3' })
    assert.equal(to, '/store/cart?notice=updated')
    assert.deepEqual(calls, ['POST carts/cart_1/line-items/item_1', 'saved'])
  })
})

test('proof profile: an adopted cart and a line that is not there keep their own answers', async () => {
  await withProof('yes', async () => {
    assert.equal((await post(remove, { session:{ phase:'open', cartId:'cart_1', account:{ adopted:true } } })).to, '/store/cart?error=account')
    assert.equal((await post({ action:'remove', line_id:'item_9' })).to, '/store/cart?error=invalid')
  })
})

test('browser proof: any failed step fails the run, and a run without F3 steps does not pass', async () => {
  const { verdict } = await import('./f3-runner.mjs')
  const step = (title, pass) => ({ title, pass })
  assert.deepEqual(verdict([step('F3 · a', true), step('Keep · b', true)]), [])
  assert.deepEqual(verdict([step('F3 · a', false), step('Keep · b', false)]), ['F3 · a', 'Keep · b'])
  assert.throws(() => verdict([step('Keep · b', true)]), /no F3 step/)
})
