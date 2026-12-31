// Milestone B section 3: an unavailable cart line blocks only itself (docs/product/MILESTONE-B-STANDARDS.md).
// Offline: the real cart page; session and store calls are stand-ins.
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
const gone = { ...line, id:'item_2', title:'Pen rest', variant_id:'variant_2', product_handle:'pen-rest' }
const stock = (id, quantity, currency = 'php') => ({ metadata:{ source:'direct' }, variants:[{ id, manage_inventory:true, inventory_quantity:quantity, calculated_price:currency && { currency_code:currency, calculated_amount:520 } }] })
const catalog = products => ({ isSupplierProofProduct:() => false, getProduct:async handle => { const found = handle in products ? products[handle] : stock('variant_1', 9); if (found instanceof Error) throw found; return found } })

function world({ session = { phase:'open', cartId:'cart_1' }, items = [line, gone], customer, refusal, products = { 'pen-rest':stock('variant_2', 0) }, simulation = false } = {}) {
  const calls = []
  const cart = { id:'cart_1', currency_code:'php', items, item_subtotal:104000, ...(customer && { customer:{ id:customer }, customer_id:customer }) }
  const component = () => null
  const stubs = {
    'next/link':{ __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) },
    'next/image':{ __esModule:true, default:() => null },
    '../checkout-mode':{ isSimulationCheckout:() => simulation },
    '../account/identity':{ shopperEmail:async () => null }, // DX-LIGHT: the cart summary asks who is signed in; these cases are a guest
    '../order-totals':{ __esModule:true, default:component },
    // B2: price changes have their own tests (price-notice.test.mjs).
    './price-change':{ currentPrices:async () => ({}), priceChanges:() => [] },
    '../catalog':catalog(products), './save-for-later':{ __esModule:true, default:({ handle }) => h('button', { 'data-save':handle }, 'Save for later') },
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
const owned = { customer:'cus_1' }
const rows = html => Object.fromEntries([...html.matchAll(/<li id="line-(item_\d)"[\s\S]*?<\/li>/g)].map(found => [found[1], found[0]]))
const stuck = /Pen rest is unavailable\./

test('an unavailable line offers Remove and Save for later, and the other line is untouched', async () => {
  const html = await page(), row = rows(html)
  assert.match(row.item_2, /Unavailable/)
  assert.match(row.item_2, /data-save="pen-rest"/)
  assert.match(row.item_2, /value="remove"/)
  assert.doesNotMatch(row.item_2, /value="update"/)
  assert.doesNotMatch(row.item_1, /Unavailable|data-save/)
  assert.match(row.item_1, /value="update"/)
  assert.match(html, stuck)
  assert.match(html, /href="#line-item_2"/)
})

test('no price in the cart currency, or a product no longer sold, is unavailable', async () => {
  for (const product of [stock('variant_2', 5, 'usd'), stock('variant_2', 5, null), undefined, stock('variant_other', 5)]) {
    assert.match(rows(await page({}, { products:{ 'pen-rest':product } })).item_2, /Unavailable/)
  }
})

test('less stock than the quantity keeps the quantity form, so the buyer can lower it', async () => {
  const row = rows(await page({}, { products:{ 'pen-rest':stock('variant_2', 1) } })).item_2
  assert.match(row, /Not enough stock for this quantity\./)
  assert.match(row, /value="update"/)
  assert.match(row, /data-save="pen-rest"/)
})

test('a failed product read flags nothing', async () => {
  const html = await page({}, { products:{ 'pen-rest':new Error('store down') } })
  assert.doesNotMatch(html, /Unavailable|data-save|is unavailable/)
})

test('a protected cart shows the line as unavailable with no action', async () => {
  await withProof('yes', async () => {
    const row = rows(await page({}, owned)).item_2
    assert.match(row, /Unavailable/)
    assert.match(row, /Items can’t be removed here\./)
    assert.doesNotMatch(row, /<form|data-save|change quantities/)
    const html = await page({}, owned)
    assert.match(html, /can’t be checked out/)
    assert.doesNotMatch(html, /to continue\./)
  })
})

test('checkout is not offered while a line is unavailable, and the refusal points at it', async () => {
  const html = await page({ error:'unavailable' }, { simulation:true })
  assert.doesNotMatch(html, /href="\/store\/checkout"/)
  assert.match(html, /role="alert">Pen rest is unavailable\./)
  assert.doesNotMatch(html, /Check the available stock/)
  assert.match(await page({}, { simulation:true, products:{} , items:[line] }), /href="\/store\/checkout"/)
})

test('save for later keeps the product before anything is removed', async () => {
  const { saveForLater } = compile('app/store/catalog-favorites.tsx', { './catalog-actions.module.css':{}, '../components/action-icon':{} })
  const store = initial => { let value = initial; return { getItem:() => value, setItem:(_, next) => { value = next }, read:() => value } }
  const device = store('["desk-tray"]')
  assert.equal(await saveForLater('pen-rest', async () => ({ kind:'device' }), device), true)
  assert.equal(device.read(), '["desk-tray","pen-rest"]')
  assert.equal(await saveForLater('pen-rest', async () => ({ kind:'device' }), device), true, 'already saved stays saved')
  assert.equal(device.read(), '["desk-tray","pen-rest"]')
  const account = store(null)
  assert.equal(await saveForLater('pen-rest', async body => { assert.deepEqual(body, { action:'merge', handles:['pen-rest'] }); return { kind:'list', list:['pen-rest'] } }, account), true)
  assert.equal(account.read(), null, 'nothing is left on the device for a signed-in buyer')
  assert.equal(await saveForLater('pen-rest', async () => ({ kind:'list', list:['other'] }), account), false, 'a full list did not take it')
  assert.equal(await saveForLater('pen-rest', async () => ({ kind:'failed' }), account), false)
  assert.equal(await saveForLater('pen-rest', async () => ({ kind:'device' }), { getItem:() => null, setItem:() => { throw new Error('refused') } }), false)
  assert.equal(await saveForLater('pen-rest', async () => ({ kind:'device' }), store(JSON.stringify(Array.from({ length:200 }, (_, i) => 'p' + i)))), false)
})
