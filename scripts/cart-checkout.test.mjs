import { readFileSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { parseEnv } from 'node:util'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completionProof, completionProofHeader } from './checkout-completion-test-helper.mjs'

const localEnv = parseEnv(readFileSync('apps/storefront/.env.local', 'utf8'))
const { MEDUSA_PUBLISHABLE_KEY: key, MEDUSA_BACKEND_URL: backend, MERQLOOM_CHECKOUT_SECRET: secret } = localEnv
const origin = 'http://127.0.0.1:18000'
const storeHeaders = { 'x-publishable-api-key': key }

async function native(path) {
  const response = await fetch(`${backend}/store/${path}`, { headers: storeHeaders })
  assert.equal(response.status, 200)
  return response.json()
}
async function variants() {
  const { regions } = await native('regions')
  const region = regions.find(r => r.currency_code === 'php' && r.countries.some(c => c.iso_2 === 'ph'))
  assert.ok(region)
  const { products } = await native(`products?${new URLSearchParams({region_id:region.id, fields:'handle,variants.id,variants.sku,variants.inventory_quantity'})}`)
  return Object.fromEntries(products.flatMap(p => p.variants.map(v => [v.sku, {...v, handle:p.handle}])))
}
async function post(path, fields, cookie, requestOrigin = origin) {
  return fetch(requestOrigin + path, { method:'POST', redirect:'manual', headers:{ origin:requestOrigin, 'content-type':'application/x-www-form-urlencoded', ...(cookie && {cookie}) }, body:new URLSearchParams(fields) })
}

function nativeCompletion(cartId, proof, query = '', publishableKey = key) {
  return fetch(`${backend}/store/carts/${cartId}/complete${query}`, {
    method:'POST', headers:{'x-publishable-api-key':publishableKey, 'content-type':'application/json', ...(proof && {[completionProofHeader]:proof})}, body:'{}',
  })
}

async function assertCompletionDenied(cartId, proof, publishableKey) {
  const response = await nativeCompletion(cartId, proof, '', publishableKey)
  assert.equal(response.status, 404)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), {error:{code:'CHECKOUT_UNAVAILABLE'}})
}

async function signedNativeReceipt(cartId, query, proof = completionProof(secret, cartId, key)) {
  const response = await nativeCompletion(cartId, proof, query)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const result = await response.json()
  assert.deepEqual(Object.keys(result).sort(), ['order','type'])
  assert.equal(result.type, 'order')
  assert.deepEqual(Object.keys(result.order).sort(),
    ['currency_code','display_id','item_subtotal','items','shipping_total','tax_total','total'])
  assert.ok(result.order.items.length)
  for (const item of result.order.items) assert.deepEqual(Object.keys(item).sort(), ['quantity','title','total','variant_title'])
  return result.order
}

test('adding the selected native variant creates a persistent session cart', async () => {
  const all = await variants()
  const natural = all['MQ-DIRECT-TRAY']
  const response = await post('/store/cart/action', {action:'add',handle:natural.handle,variant_id:natural.id,quantity:'1'})
  assert.equal(response.status, 303)
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie, 'cart session cookie is set')
  assert.match(response.headers.get('set-cookie'), /HttpOnly/i)
  const cart = await fetch(origin + '/store/cart', {headers:{cookie}})
  assert.equal(cart.status, 200)
  assert.match(await cart.text(), /Desk tray/)
})

test('checkout rejects missing fields and completes one simulated order', async () => {
  const all = await variants()
  const natural = all['MQ-DIRECT-TRAY']
  const added = await post('/store/cart/action', {action:'add',handle:natural.handle,variant_id:natural.id,quantity:'1'})
  const cookie = added.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie)
  const invalid = await post('/store/checkout/action', {action:'prepare',email:'wrong'}, cookie)
  assert.equal(invalid.status, 303)
  assert.match(invalid.headers.get('location'), /invalid=/)
  const invalidPage = await fetch(invalid.headers.get('location'), {headers:{cookie}})
  const html = await invalidPage.text()
  assert.match(html, /Enter a valid email/)
  assert.match(html, /Enter a first name/)
  const prepared = await post('/store/checkout/action', {action:'prepare',email:'shopper@example.test',first_name:'Demo',last_name:'Shopper',address_1:'1 Sample Street',city:'Makati',postal_code:'1200'}, cookie)
  assert.equal(prepared.status, 303)
  assert.match(prepared.headers.get('location'), /review/)
  const review = await (await fetch(prepared.headers.get('location'), {headers:{cookie}})).text()
  assert.match(review, /Simulated shipping/)
  assert.match(review, /PHP\s460\.00/)
  const redis = redisClient()
  try {
    const {cartId} = await sessionFor(redis, cookie)
    await assertCompletionDenied(cartId)
    await assertCompletionDenied(cartId, 'malformed')
    await assertCompletionDenied(cartId, completionProof(secret, 'cart_other', key))
    await assertCompletionDenied(cartId, completionProof(secret, cartId, 'pk_other'))
    await assertCompletionDenied(cartId, undefined, '')
    await assertCompletionDenied(cartId, undefined, 'pk_invalid')
    await assertCompletionDenied(cartId, completionProof(secret, cartId, key, Math.floor(Date.now() / 1000) - 1))
    await assertCompletionDenied(cartId, completionProof(secret, cartId, key, Math.floor(Date.now() / 1000) + 3600))
    assert.equal((await orderCount(cartId)).length, 0)
  } finally { await redis.quit() }
  const completed = await post('/store/checkout/action', {action:'complete'}, cookie)
  assert.equal(completed.status, 303)
  assert.match(completed.headers.get('location'), /confirmation/)
  const confirmation = await (await fetch(completed.headers.get('location'), {headers:{cookie}})).text()
  assert.match(confirmation, /Test order confirmed/)
  assert.match(confirmation, /PHP\s460\.00/)
})

test('reset cannot erase a cart while another operation holds its session lock', async () => {
  const redis = redisClient()
  const all = await variants()
  const natural = all['MQ-DIRECT-TRAY']
  const added = await post('/store/cart/action', {action:'add',handle:natural.handle,variant_id:natural.id,quantity:'1'})
  const cookie = added.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie)
  const token = cookie.split('=')[1]
  const sessionKey = `merqloom:checkout:session:${token}`
  try {
    assert.equal(await redis.set(`${sessionKey}:lock`, 'test-owner', 'EX', 15, 'NX'), 'OK')
    const reset = await post('/store/cart/action', {action:'reset'}, cookie)
    assert.equal(reset.status, 303)
    assert.match(reset.headers.get('location'), /busy/)
    const completion = await post('/store/checkout/action', {action:'complete'}, cookie)
    assert.equal(completion.status, 303)
    assert.match(completion.headers.get('location'), /busy/)
    assert.ok(await redis.get(sessionKey), 'session and cart remain available')
  } finally {
    await redis.del(`${sessionKey}:lock`, sessionKey)
    await redis.quit()
  }
})

const requireFromStore = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const Redis = requireFromStore('ioredis')
const { Client } = requireFromStore('pg')
const backendEnv = parseEnv(readFileSync('apps/backend/.env', 'utf8'))
const contact = {email:'shopper@example.test',first_name:'Demo',last_name:'Shopper',address_1:'1 Sample Street',city:'Makati',postal_code:'1200'}
function redisClient() { return new Redis(localEnv.MERQLOOM_REDIS_URL) }
function cookieFrom(response) { return response.headers.get('set-cookie')?.split(';')[0] }
async function sessionFor(redis, cookie) { return JSON.parse(await redis.get(`merqloom:checkout:session:${cookie.split('=')[1]}`)) }
async function addCart(variant, quantity = 1) {
  const response = await post('/store/cart/action', {action:'add',handle:variant.handle,variant_id:variant.id,quantity:String(quantity)})
  assert.equal(response.status, 303)
  assert.match(response.headers.get('location'), /notice=updated/)
  const cookie = cookieFrom(response)
  assert.ok(cookie)
  return cookie
}
async function nativeCart(id) { return (await native(`carts/${id}?fields=%2Bitems.total`)).cart }
function fixture(action) {
  execFileSync('pnpm', ['--dir','apps/backend','exec','medusa','exec','./src/scripts/mq103-test-fixture.ts'], {
    env:{...process.env, MQ103_FIXTURE_ACTION:action, MEDUSA_DISABLE_TELEMETRY:'true'}, stdio:'ignore', timeout:60000,
  })
}
async function orderCount(cartId) {
  const db = new Client({connectionString:backendEnv.DATABASE_URL})
  await db.connect()
  try { return (await db.query('select order_id from order_cart where cart_id=$1', [cartId])).rows.map(row => row.order_id) }
  finally { await db.end() }
}

async function assertRecoveredReceipt({redis, cookie, cartId, orderId, nativeReceipt, html}) {
  const session = await sessionFor(redis, cookie)
  assert.equal(session.phase, 'complete')
  assert.ok(session.cartId === cartId, 'checkout still uses the original cart')
  assert.equal(session.order?.displayId, nativeReceipt.display_id, 'Redis and Medusa agree on the receipt number')
  assert.equal(session.order?.total, nativeReceipt.total, 'Redis and Medusa agree on the total')
  const linked = await orderCount(cartId)
  assert.equal(linked.length, 1)
  assert.ok(linked[0] === orderId, 'recovery preserved the original native order link')
  const visibleText = html.replace(/<!--[\s\S]*?-->/g, '')
  assert.ok(visibleText.includes(`Order #${nativeReceipt.display_id} is confirmed.`), 'the confirmation shows the same receipt number')
}

test('a rejected address edit revokes review until valid details are reviewed again', async () => {
  const all = await variants(), redis = redisClient()
  try {
    const cookie = await addCart(all['MQ-DIRECT-TRAY'])
    const {cartId} = await sessionFor(redis, cookie)
    const prepared = await post('/store/checkout/action', {action:'prepare', ...contact}, cookie)
    assert.match(prepared.headers.get('location'), /review/)
    const rejected = await post('/store/checkout/action', {action:'prepare', ...contact, postal_code:'12'}, cookie)
    assert.match(rejected.headers.get('location'), /invalid=postal_code/)
    const page = await (await fetch(rejected.headers.get('location'), {headers:{cookie}})).text()
    assert.ok(page.includes('Enter a four-digit postal code.'), `the address form shows the rejected postal code error (old review visible: ${page.includes('Review your order')}; submit visible: ${page.includes('Place test order')})`)
    assert.ok(!page.includes('Place test order'), 'the old review cannot be submitted')
    const blocked = await post('/store/checkout/action', {action:'complete'}, cookie)
    assert.match(blocked.headers.get('location'), /error=invalid/)
    assert.ok((await sessionFor(redis, cookie)).cartId === cartId, 'the original cart is preserved')
    assert.equal((await orderCount(cartId)).length, 0)
    const reviewedAgain = await post('/store/checkout/action', {action:'prepare', ...contact}, cookie)
    assert.match(reviewedAgain.headers.get('location'), /review/)
    const completed = await post('/store/checkout/action', {action:'complete'}, cookie)
    assert.match(completed.headers.get('location'), /confirmation/)
    assert.equal((await orderCount(cartId)).length, 1)
  } finally { await redis.quit() }
})

test('a signing mismatch keeps the reviewed cart recoverable and fenced', {timeout:60000}, async () => {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const mismatchOrigin = `http://127.0.0.1:${port}`
  const mismatched = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', String(port)], {
    cwd:'apps/storefront', stdio:'ignore', env:{...process.env, NODE_ENV:'production', MERQLOOM_LOOPBACK_HTTP:'true',
      MERQLOOM_CHECKOUT_SECRET:randomBytes(32).toString('hex')},
  })
  const redis = redisClient()
  try {
    let ready = false
    for (let attempt = 0; attempt < 50 && mismatched.exitCode === null; attempt++) {
      try {
        const response = await fetch(mismatchOrigin, {signal:AbortSignal.timeout(1000)})
        ready = response.ok
        await response.body?.cancel()
        if (ready) break
      } catch {}
      await delay(200)
    }
    assert.ok(ready, 'the disposable production storefront with a mismatched secret started')
    const all = await variants()
    const cookie = await addCart(all['MQ-DIRECT-TRAY'])
    const {cartId} = await sessionFor(redis, cookie)
    const reviewed = await post('/store/checkout/action', {action:'prepare', ...contact}, cookie)
    assert.match(reviewed.headers.get('location'), /review/)
    const denied = await post('/store/checkout/action', {action:'complete'}, cookie, mismatchOrigin)
    assert.match(denied.headers.get('location'), /error=uncertain/)
    assert.equal((await sessionFor(redis, cookie)).phase, 'completing')
    assert.equal((await orderCount(cartId)).length, 0)
    for (const [path,fields] of [['/store/cart/action',{action:'reset'}],['/store/checkout/action',{action:'prepare',...contact}]]) {
      assert.match((await post(path, fields, cookie)).headers.get('location'), /error=uncertain/)
    }
    assert.match((await post('/store/checkout/action', {action:'complete'}, cookie)).headers.get('location'), /confirmation/)
    assert.equal((await orderCount(cartId)).length, 1)
  } finally {
    mismatched.kill('SIGTERM')
    if (mismatched.exitCode === null && mismatched.signalCode === null) {
      await Promise.race([once(mismatched, 'exit'), delay(5000, undefined, {ref:false})])
    }
    if (mismatched.exitCode === null && mismatched.signalCode === null) mismatched.kill('SIGKILL')
    await redis.quit()
  }
})

test('separate sessions, invalid variants, quantities, and supplier stock are enforced', async () => {
  const all = await variants()
  const natural = all['MQ-DIRECT-TRAY'], walnut = all['MQ-DIRECT-TRAY-WALNUT'], pouch = all['MQ-SUPPLIER-POUCH']
  const redis = redisClient()
  try {
    const first = await addCart(natural)
    const second = await addCart(walnut)
    const firstSession = await sessionFor(redis, first), secondSession = await sessionFor(redis, second)
    assert.notEqual(firstSession.cartId, secondSession.cartId)
    assert.deepEqual((await nativeCart(firstSession.cartId)).items.map(i => i.variant_id), [natural.id])
    assert.deepEqual((await nativeCart(secondSession.cartId)).items.map(i => i.variant_id), [walnut.id])
    const line = (await nativeCart(firstSession.cartId)).items[0]
    for (const fields of [
      {action:'add',handle:natural.handle,variant_id:'variant_missing',quantity:'1'},
      {action:'add',handle:pouch.handle,variant_id:pouch.id,quantity:'1'},
      {action:'add',handle:natural.handle,variant_id:natural.id,quantity:String(natural.inventory_quantity + 1)},
      {action:'update',line_id:line.id,quantity:'0'},
      {action:'update',line_id:line.id,quantity:'1.5'},
      {action:'update',line_id:line.id,quantity:'9999'},
    ]) {
      const response = await post('/store/cart/action', fields, first)
      assert.match(response.headers.get('location'), /error=/)
    }
    assert.equal((await nativeCart(firstSession.cartId)).items[0].quantity, 1)
    const foreign = await fetch(origin + '/store/cart/action', {method:'POST',redirect:'manual',headers:{origin:'https://elsewhere.example','content-type':'application/x-www-form-urlencoded',cookie:first},body:'action=reset'})
    assert.equal(foreign.status, 403)
  } finally { await redis.quit() }
})

test('two distinct direct-stock products coexist, update, remove, and match native totals', async () => {
  fixture('enable')
  const redis = redisClient()
  try {
    const all = await variants()
    const natural = all['MQ-DIRECT-TRAY'], coaster = all['MQ103-FIXTURE-COASTER']
    assert.ok(coaster, 'test fixture is published in the demo channel')
    const cookie = await addCart(natural)
    const added = await post('/store/cart/action', {action:'add',handle:coaster.handle,variant_id:coaster.id,quantity:'2'}, cookie)
    assert.match(added.headers.get('location'), /notice=updated/)
    const {cartId} = await sessionFor(redis, cookie)
    let cart = await nativeCart(cartId)
    assert.equal(cart.items.length, 2)
    assert.equal(cart.item_subtotal, 700)
    let html = await (await fetch(origin + '/store/cart', {headers:{cookie}})).text()
    assert.match(html, /PHP\s700\.00/)
    const coasterLine = cart.items.find(item => item.variant_id === coaster.id)
    assert.ok(coasterLine)
    const updated = await post('/store/cart/action', {action:'update',line_id:coasterLine.id,quantity:'3'}, cookie)
    assert.match(updated.headers.get('location'), /notice=updated/)
    cart = await nativeCart(cartId)
    assert.equal(cart.item_subtotal, 825)
    html = await (await fetch(origin + '/store/cart', {headers:{cookie}})).text()
    assert.match(html, /PHP\s825\.00/)
    const removed = await post('/store/cart/action', {action:'remove',line_id:coasterLine.id}, cookie)
    assert.match(removed.headers.get('location'), /notice=updated/)
    cart = await nativeCart(cartId)
    assert.equal(cart.items.length, 1)
    assert.equal(cart.item_subtotal, 450)
    html = await (await fetch(origin + '/store/cart', {headers:{cookie}})).text()
    assert.match(html, /PHP\s450\.00/)
    assert.doesNotMatch(html, /Fixture coaster/)
  } finally { await redis.quit(); fixture('disable') }
  const remaining = await variants()
  assert.equal(remaining['MQ103-FIXTURE-COASTER'], undefined)
})

test('an unavailable native cart offers explicit recovery', async () => {
  const all = await variants(), redis = redisClient(), db = new Client({connectionString:backendEnv.DATABASE_URL})
  const cookie = await addCart(all['MQ-DIRECT-TRAY'])
  try {
    const {cartId} = await sessionFor(redis, cookie)
    await db.connect()
    await db.query('update cart set deleted_at=now() where id=$1', [cartId])
    const page = await (await fetch(origin + '/store/cart', {headers:{cookie}})).text()
    assert.match(page, /Cart unavailable/)
    const reset = await post('/store/cart/action', {action:'reset'}, cookie)
    assert.match(reset.headers.get('location'), /notice=reset/)
  } finally { await db.end(); await redis.quit() }
})

test('concurrent completion, interrupted response and retries yield one durable order per cart', async () => {
  const all = await variants(), redis = redisClient()
  try {
    for (const interrupted of [false, true]) {
      const cookie = await addCart(all['MQ-DIRECT-TRAY'])
      const {cartId} = await sessionFor(redis, cookie)
      const prepared = await post('/store/checkout/action', {action:'prepare',...contact}, cookie)
      assert.match(prepared.headers.get('location'), /review/)
      if (interrupted) {
        const controller = new AbortController()
        const sent = fetch(origin + '/store/checkout/action', {method:'POST',redirect:'manual',signal:controller.signal,headers:{origin,'content-type':'application/x-www-form-urlencoded',cookie},body:'action=complete'}).catch(() => null)
        let observed = false
        for (let attempt = 0; attempt < 200; attempt++) {
          const session = await sessionFor(redis, cookie)
          if (session.phase === 'completing') { observed = true; controller.abort(); break }
          if (session.phase === 'complete') break
          await new Promise(resolve => setTimeout(resolve, 5))
        }
        assert.ok(observed, 'interrupted after completion was marked uncertain')
        await sent
      } else {
        const responses = await Promise.all([post('/store/checkout/action', {action:'complete'}, cookie), post('/store/checkout/action', {action:'complete'}, cookie)])
        assert.ok(responses.every(r => r.status === 303))
      }
      let retry
      for (let attempt = 0; attempt < 80; attempt++) {
        retry = await post('/store/checkout/action', {action:'complete'}, cookie)
        if (retry.headers.get('location')?.includes('/confirmation')) break
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.match(retry.headers.get('location'), /confirmation/)
      const firstHtml = await (await fetch(origin + '/store/confirmation', {headers:{cookie}})).text()
      const refreshed = await (await fetch(origin + '/store/confirmation', {headers:{cookie}})).text()
      assert.ok(firstHtml.includes('Test order confirmed'), 'checkout confirmation is visible')
      assert.ok(/PHP\s460\.00/.test(refreshed), 'the refreshed confirmation preserves the total')
      await assertCompletionDenied(cartId)
      const linked = await orderCount(cartId)
      assert.equal(linked.length, 1)
      const receipt = await signedNativeReceipt(cartId, '?fields=%2Bemail,%2Bshipping_address.*,%2Bpayment_collections.*')
      assert.equal(receipt.total, 460)
      await assertRecoveredReceipt({redis, cookie, cartId, orderId:linked[0], nativeReceipt:receipt, html:firstHtml})
    }
  } finally { await redis.quit() }
})

test('an uncertain completion stays locked when a retry cannot establish the outcome', async () => {
  const all = await variants(), redis = redisClient()
  try {
    const cookie = await addCart(all['MQ-DIRECT-TRAY'])
    const sessionKey = `merqloom:checkout:session:${cookie.split('=')[1]}`
    const session = await sessionFor(redis, cookie)
    session.phase = 'completing'
    session.cartId = 'cart_missing'
    await redis.set(sessionKey, JSON.stringify(session), 'EX', 60)
    const edit = await post('/store/checkout/action', {action:'prepare', ...contact, postal_code:'12'}, cookie)
    assert.match(edit.headers.get('location'), /uncertain/)
    assert.equal((await sessionFor(redis, cookie)).phase, 'completing')
    const retry = await post('/store/checkout/action', {action:'complete'}, cookie)
    assert.match(retry.headers.get('location'), /uncertain/)
    assert.equal((await sessionFor(redis, cookie)).phase, 'completing')
    const page = await (await fetch(origin + '/store/checkout', {headers:{cookie}})).text()
    assert.match(page, /Check simulated order status/)
    const reset = await post('/store/cart/action', {action:'reset'}, cookie)
    assert.match(reset.headers.get('location'), /uncertain/)
  } finally { await redis.quit() }
})

test('editing checkout refreshes the native payment session to the final cart total', async () => {
  const all = await variants(), redis = redisClient()
  try {
    const cookie = await addCart(all['MQ-DIRECT-TRAY'])
    const {cartId} = await sessionFor(redis, cookie)
    assert.match((await post('/store/checkout/action', {action:'prepare',...contact}, cookie)).headers.get('location'), /review/)
    const edit = await (await fetch(origin + '/store/checkout?edit=1', {headers:{cookie}})).text()
    assert.match(edit, /value="shopper@example\.test"/)
    assert.match(edit, /value="Makati"/)
    let cart = await nativeCart(cartId)
    assert.match((await post('/store/cart/action', {action:'update',line_id:cart.items[0].id,quantity:'2'}, cookie)).headers.get('location'), /updated/)
    assert.match((await post('/store/checkout/action', {action:'prepare',...contact}, cookie)).headers.get('location'), /review/)
    cart = await nativeCart(cartId)
    assert.equal(cart.total, 910)
    assert.equal(cart.payment_collection.amount, cart.total)
    assert.ok(cart.payment_collection.payment_sessions.some(s => s.provider_id === 'pp_system_default' && s.amount === cart.total))
  } finally { await redis.quit() }
})

test('a lost backend response can be retried against the original cart after proof expiry', async () => {
  const all = await variants(), redis = redisClient()
  try {
    const cookie = await addCart(all['MQ-DIRECT-TRAY'])
    const sessionKey = `merqloom:checkout:session:${cookie.split('=')[1]}`
    const session = await sessionFor(redis, cookie)
    assert.match((await post('/store/checkout/action', {action:'prepare',...contact}, cookie)).headers.get('location'), /review/)
    session.phase = 'completing'
    await redis.set(sessionKey, JSON.stringify(session), 'EX', 60)
    const expiry = Math.floor(Date.now() / 1000) + 4
    const firstProof = completionProof(secret, session.cartId, key, expiry)
    const nativeResult = await signedNativeReceipt(session.cartId, '', firstProof)
    assert.equal(nativeResult.total, 460)
    const linked = await orderCount(session.cartId)
    assert.equal(linked.length, 1)
    await new Promise(resolve => setTimeout(resolve, Math.max(0, expiry * 1000 - Date.now() + 50)))
    await assertCompletionDenied(session.cartId, firstProof)
    const retry = await post('/store/checkout/action', {action:'complete'}, cookie)
    assert.match(retry.headers.get('location'), /confirmation/)
    const receipt = await fetch(origin + '/store/confirmation', {headers:{cookie}})
    await assertRecoveredReceipt({redis, cookie, cartId:session.cartId, orderId:linked[0], nativeReceipt:nativeResult, html:await receipt.text()})
  } finally { await redis.quit() }
})

test('cart accepts the browser localhost origin when loopback HTTP is enabled', async () => {
  const localhost = new URL(origin)
  localhost.hostname = 'localhost'
  const response = await post('/store/cart/action', { action:'invalid' }, undefined, localhost.origin)
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), localhost.origin + '/store/cart?error=invalid')
  await response.body?.cancel()
})
