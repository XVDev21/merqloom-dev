import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

const loopback = '127.0.0.1'
// Loaded only by the disposable stack tests, so the lightweight cases need no installed dependencies.
const drivers = async () => ({
  pg: (await import('../apps/storefront/node_modules/pg/lib/index.js')).default,
  Redis: (await import('../apps/storefront/node_modules/ioredis/built/index.js')).default,
})

// The actual storefront currency rules, loaded without Next or a backend.
async function currencyRules() {
  const source = path => readFile(new URL('../apps/storefront/src/app/store/' + path, import.meta.url), 'utf8')
  const load = code => import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(code, { mode: 'transform' }) + '\n// ' + Math.random()).toString('base64'))
  const mode = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes((await source('checkout-mode.ts')).replace("import 'server-only'", ''))).toString('base64')
  const code = (await source('cart-native.ts')).replace("import 'server-only'", '').replace("from './checkout-mode'", 'from ' + JSON.stringify(mode))
  assert.ok(code.includes(mode), 'cart-native.ts must import its checkout mode from ./checkout-mode')
  return load(code)
}

const modeVariables = ['MERQLOOM_BOOTSTRAP_PROFILE', 'MERQLOOM_CHECKOUT_MODE', 'MERQLOOM_TEST_DISPOSABLE', 'MERQLOOM_MQ203A_DISPOSABLE']
async function withEnvironment(values, run) {
  const saved = Object.fromEntries(modeVariables.map(name => [name, process.env[name]]))
  for (const name of modeVariables) {
    if (values[name] === undefined) delete process.env[name]
    else process.env[name] = values[name]
  }
  try { return await run() } finally {
    for (const name of modeVariables) {
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    }
  }
}

test('direct commercial account mode selects USD only with its explicit disposable profile', async () => {
  const { checkoutCurrency } = await currencyRules()
  const supplier = { publishableKey: 'pk_fixture', buyerToken: 'token' }
  const commercial = { MERQLOOM_BOOTSTRAP_PROFILE: 'commercial' }
  const cases = [
    ['account proof', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'account', MERQLOOM_TEST_DISPOSABLE: 'yes' }, undefined, 'usd'],
    ['simulation, test disposable', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'simulation', MERQLOOM_TEST_DISPOSABLE: 'yes' }, undefined, 'usd'],
    ['simulation, MQ-203a disposable', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'simulation', MERQLOOM_MQ203A_DISPOSABLE: 'yes' }, undefined, 'usd'],
    ['account without disposable', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'account' }, undefined, 'php'],
    ['account with only the MQ-203a marker', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'account', MERQLOOM_MQ203A_DISPOSABLE: 'yes' }, undefined, 'php'],
    ['account with a non-exact marker', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'account', MERQLOOM_TEST_DISPOSABLE: 'true' }, undefined, 'php'],
    ['no mode', { ...commercial, MERQLOOM_TEST_DISPOSABLE: 'yes' }, undefined, 'php'],
    ['other mode', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'live', MERQLOOM_TEST_DISPOSABLE: 'yes' }, undefined, 'php'],
    ['simulation without disposable', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'simulation' }, undefined, 'php'],
    ['demo profile in account proof', { MERQLOOM_BOOTSTRAP_PROFILE: 'demo', MERQLOOM_CHECKOUT_MODE: 'account', MERQLOOM_TEST_DISPOSABLE: 'yes' }, undefined, 'php'],
    ['no profile in account proof', { MERQLOOM_CHECKOUT_MODE: 'account', MERQLOOM_TEST_DISPOSABLE: 'yes' }, undefined, 'php'],
    ['supplier proof in account proof', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'account', MERQLOOM_TEST_DISPOSABLE: 'yes' }, supplier, 'php'],
    ['supplier proof in simulation', { ...commercial, MERQLOOM_CHECKOUT_MODE: 'simulation', MERQLOOM_TEST_DISPOSABLE: 'yes' }, supplier, 'php'],
  ]
  for (const [name, values, access, expected] of cases) {
    assert.equal(await withEnvironment(values, () => checkoutCurrency(access)), expected, name)
  }
})

test('the PH region must be the single native match for the currency', async () => {
  const { selectPhilippineRegion } = await currencyRules()
  const region = (id, currency, countries) => ({ id, currency_code: currency, countries: countries.map(iso_2 => ({ iso_2 })) })
  assert.equal(selectPhilippineRegion([region('reg_usd', 'usd', ['ph']), region('reg_php', 'php', ['ph'])], 'usd').id, 'reg_usd')
  assert.throws(() => selectPhilippineRegion([region('reg_php', 'php', ['ph'])], 'usd'), /Philippine region unavailable/)
  assert.throws(() => selectPhilippineRegion([region('reg_us', 'usd', ['us'])], 'usd'), /Philippine region unavailable/)
  assert.throws(() => selectPhilippineRegion([region('reg_a', 'usd', ['ph']), region('reg_b', 'usd', ['ph', 'sg'])], 'usd'), /Philippine region unavailable/)
  assert.throws(() => selectPhilippineRegion([], 'usd'), /Philippine region unavailable/)
})

async function listen(server, port = 0) {
  server.listen(port, loopback)
  await once(server, 'listening')
  return server.address().port
}

async function reservePort(port) {
  const probe = createServer()
  const reserved = await listen(probe, port)
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()))
  return reserved
}

test('occupied test endpoint is rejected without sending a request', async () => {
  let requests = 0
  const sentinel = createServer((_request, response) => {
    requests++
    response.writeHead(200).end()
  })
  const port = await listen(sentinel)
  try {
    await assert.rejects(reservePort(port), { code: 'EADDRINUSE' })
    assert.equal(requests, 0)
  } finally {
    sentinel.close()
  }
})

// Starts the production storefront against the verified disposable C1-S1b stack, behind a private proxy.
// `simulation` runs the accepted receipt scenario below; `account` hands the ready stack to a scenario instead.
async function receiptStack(checkoutMode, scenario) {
  const { pg, Redis } = await drivers()
  assert.equal(process.env.MERQLOOM_C1_RECEIPT_DISPOSABLE, 'yes')
  const backend = new URL(process.env.MERQLOOM_C1_BACKEND)
  assert.equal(backend.origin, 'http://mq-c1-s1b-api:9000')
  const db = new pg.Client({ connectionString: process.env.DATABASE_URL })
  const redisUrl = process.env.MERQLOOM_REDIS_URL
  assert.equal(redisUrl, 'redis://mq-c1-s1b-redis:6379')
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null })
  let server
  let next
  try {
    await db.connect()
    const { rows: [target] } = await db.query("select current_database() as name, current_setting('merqloom.c1_receipt_disposable', true) as disposable")
    assert.deepEqual(target, { name: 'mq_c1_s1b_usd', disposable: 'enabled' })
    assert.equal(await redis.get('merqloom:c1-s1b:disposable'), 'enabled')
    const { rows: [key] } = await db.query("select token from api_key where type='publishable' and deleted_at is null and revoked_at is null")
    const nativeHeaders = { 'x-publishable-api-key': key.token }
    const products = await (await fetch(new URL('/store/products?fields=handle,variants.id', backend), { headers: nativeHeaders })).json()
    const variant = currency => products.products.find(product => product.handle === 'receipt-fixture-' + currency).variants[0].id
    let completion = 0
    let accountCurrency
    const nonce = randomBytes(12).toString('hex')
    let reachedPrivateProxy = false
    const sessionSecret = randomBytes(32).toString('hex')
    server = createServer(async (request, response) => {
      try {
        const body = []
        for await (const chunk of request) body.push(chunk)
        const headers = { ...request.headers }
        delete headers.host
        const upstream = await fetch(new URL(request.url, backend), {
          method: request.method, headers, ...(body.length && { body: Buffer.concat(body) }),
        })
        const raw = await upstream.text()
        const url = new URL(request.url, backend)
        if (url.pathname === '/store/products' && url.searchParams.get('q') === nonce) reachedPrivateProxy = true
        if (accountCurrency && request.method === 'GET' && /^\/store\/carts\/[^/]+$/.test(url.pathname) && upstream.ok) {
          const account = JSON.parse(raw)
          account.cart.currency_code = accountCurrency
          response.writeHead(200, { 'content-type': 'application/json' })
          return response.end(JSON.stringify(account))
        }
        const matchesCompletion = request.method === 'POST' && /^\/store\/carts\/[^/]+\/complete$/.test(request.url)
        if (matchesCompletion && upstream.ok) {
          completion++
          if (completion === 1) return response.destroy()
          if (completion === 2) {
            const altered = JSON.parse(raw)
            altered.order.currency_code = 'php'
            response.writeHead(200, { 'content-type': 'application/json' })
            return response.end(JSON.stringify(altered))
          }
        }
        response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' })
        response.end(raw)
      } catch {
        response.writeHead(502).end()
      }
    })
    const proxyPort = await listen(server)
    const port = await reservePort()
    const origin = 'http://' + loopback + ':' + port
    next = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-H', loopback, '-p', String(port)], {
      cwd: 'apps/storefront', stdio: 'ignore',
      env: { ...process.env, MEDUSA_BACKEND_URL: 'http://' + loopback + ':' + proxyPort, MEDUSA_PUBLISHABLE_KEY: key.token,
        APP_BASE_URL: origin, AUTH0_DOMAIN: 'fixture.example.test', AUTH0_CLIENT_ID: 'synthetic-client',
        AUTH0_CLIENT_SECRET: 'synthetic-client-secret', AUTH0_SECRET: sessionSecret,
        MERQLOOM_LOOPBACK_HTTP: 'true', MERQLOOM_BOOTSTRAP_PROFILE: 'commercial',
        MERQLOOM_CHECKOUT_MODE: checkoutMode, MERQLOOM_TEST_DISPOSABLE: 'yes' },
    })
    let ready = false
    for (let attempt = 0; attempt < 80; attempt++) {
      if (next.exitCode !== null || next.signalCode !== null) break
      const response = await fetch(origin + '/store?q=' + nonce, { signal: AbortSignal.timeout(3000) }).catch(() => null)
      await response?.arrayBuffer()
      ready = response?.ok && reachedPrivateProxy && next.exitCode === null && next.signalCode === null
      if (ready) break
      await delay(250)
    }
    assert.ok(ready, 'spawned storefront must reach its private proxy before any write')
    const get = async (path, cookie) => {
      const response = await fetch(origin + path, { headers: cookie ? { cookie } : {} })
      assert.equal(response.status, 200)
      return (await response.text()).replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>|<!--.*?-->/g, '')
    }
    const post = (path, fields, cookie) => {
      assert.ok(ready && next.exitCode === null && next.signalCode === null)
      return fetch(origin + path, {
        method: 'POST', redirect: 'manual',
        headers: { origin, 'content-type': 'application/x-www-form-urlencoded', ...(cookie && { cookie }) },
        body: new URLSearchParams(fields),
      })
    }
    const checkout = (fields, cookie) => post('/store/checkout/action', fields, cookie)
    if (scenario) return await scenario({ get, post, checkout, origin, db, redis, variant, sessionSecret })
    assert.match(await get('/store'), /USD\s12\.34/)
    assert.match(await get('/store/receipt-fixture-usd'), /USD\s12\.34/)
    assert.doesNotMatch(await get('/store/receipt-fixture-php'), /(?:USD|PHP)\s450/)
    const add = currency => post('/store/cart/action', { action: 'add', handle: 'receipt-fixture-' + currency, variant_id: variant(currency), quantity: '2' })
    assert.match((await add('php')).headers.get('location'), /error=/)
    const added = await add('usd')
    const cookie = added.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie, 'USD cart created')
    assert.match(await get('/store/cart', cookie), /USD\s24\.68/)
    const { encrypt } = await import('../apps/storefront/node_modules/@auth0/nextjs-auth0/dist/server/cookies.js')
    const now = Math.floor(Date.now() / 1000)
    const accountSession = await encrypt({ user: { sub: 'fixture-buyer' }, internal: { sid: 'fixture-session', createdAt: now } }, sessionSecret, now + 60)
    const accountCookie = cookie + '; merqloom_store_account=' + accountSession
    const account = () => get('/store/account', accountCookie)
    assert.equal((await account()).match(/USD\s24\.68/g)?.length, 2)
    accountCurrency = 'php'
    assert.equal((await account()).match(/PHP\s24\.68/g)?.length, 2)
    accountCurrency = 'unknown'
    const unavailable = await account()
    assert.match(unavailable, /Cart amounts are unavailable/)
    assert.doesNotMatch(unavailable, /24\.68/)
    accountCurrency = undefined
    const prepared = await checkout({ action: 'prepare', email: 'receipt@example.test', first_name: 'Fixture', last_name: 'Buyer',
      address_1: '1 Sample Road', city: 'Makati', postal_code: '1200' }, cookie)
    assert.match(prepared.headers.get('location'), /review=1/)
    assert.match(await get('/store/checkout?review=1', cookie), /USD\s27\.18/)
    const sessionKey = 'merqloom:checkout:session:' + cookie.split('=')[1]
    const session = async () => JSON.parse(await redis.get(sessionKey))
    const finish = () => checkout({ action: 'complete' }, cookie)
    const phase = async () => (await session()).phase
    const { cartId } = await session()
    const nativeResult = async () => (await db.query(`select o.id, o.currency_code,
      (select count(*)::int from order_payment_collection l join payment p on p.payment_collection_id=l.payment_collection_id
        where l.order_id=o.id and l.deleted_at is null and p.deleted_at is null and p.currency_code='usd' and p.amount=27.18) as payments,
      (select count(*)::int from reservation_item r join order_item oi on oi.item_id=r.line_item_id
        where oi.order_id=o.id and r.deleted_at is null and r.quantity=2) as reservations
      from order_cart oc join "order" o on o.id=oc.order_id where oc.cart_id=$1 and oc.deleted_at is null`, [cartId])).rows
    assert.match((await finish()).headers.get('location'), /error=uncertain/)
    assert.equal(await phase(), 'completing')
    const original = await nativeResult()
    assert.equal(original.length, 1)
    assert.deepEqual({ ...original[0], id: undefined }, { id: undefined, currency_code: 'usd', payments: 1, reservations: 1 })
    assert.match((await finish()).headers.get('location'), /error=uncertain/)
    assert.equal(await phase(), 'completing')
    assert.doesNotMatch(await get('/store/confirmation', cookie), /USD\s27\.18/)
    assert.match((await finish()).headers.get('location'), /confirmation/)
    assert.equal((await session()).order.currency, 'usd')
    assert.match(await get('/store/confirmation', cookie), /USD\s27\.18/)
    assert.match((await finish()).headers.get('location'), /confirmation/)
    assert.deepEqual(await nativeResult(), original)
    const snapshot = await session()
    delete snapshot.order.currency
    await redis.set(sessionKey, JSON.stringify(snapshot), 'EX', 120)
    assert.match(await get('/store/confirmation', cookie), /Receipt currency needs confirmation/)
    assert.doesNotMatch(await get('/store/confirmation', cookie), /(?:USD|PHP)\s27\.18/)
  } finally {
    if (next && next.exitCode === null) {
      const stopped = once(next, 'exit')
      next.kill()
      await stopped
    }
    server?.close()
    redis.disconnect()
    await db.end()
  }
}

test('PH storefront preserves native USD receipt through response loss and currency mismatch', { timeout: 180_000 },
  () => receiptStack('simulation'))

test('direct commercial account mode prices, adds and totals native USD without checkout writes', { timeout: 180_000 },
  () => receiptStack('account', async ({ get, post, checkout, origin, db, redis, variant, sessionSecret }) => {
    const count = async () => (await db.query(`select
      (select count(*)::int from "order") as orders, (select count(*)::int from payment) as payments,
      (select count(*)::int from payment_collection) as collections, (select count(*)::int from cart_payment_collection) as cart_collections,
      (select count(*)::int from reservation_item) as reservations`)).rows[0]
    const before = await count()
    assert.match(await get('/store'), /USD\s12\.34/)
    assert.doesNotMatch(await get('/store'), /PHP\s/)
    assert.match(await get('/store/receipt-fixture-usd'), /USD\s12\.34/)
    assert.doesNotMatch(await get('/store/receipt-fixture-php'), /(?:USD|PHP)\s450/)
    const add = (currency, quantity, cookie) => post('/store/cart/action',
      { action: 'add', handle: 'receipt-fixture-' + currency, variant_id: variant(currency), quantity }, cookie)
    assert.match((await add('php', '1')).headers.get('location'), /error=/, 'a PHP-only variant cannot be sold')
    const added = await add('usd', '2')
    assert.match(added.headers.get('location'), /\/store\/cart\?notice=updated$/)
    const cookie = added.headers.get('set-cookie')?.split(';')[0]
    assert.ok(cookie, 'USD cart created')
    assert.match(await get('/store/cart', cookie), /USD\s24\.68/)
    const sessionKey = 'merqloom:checkout:session:' + cookie.split('=')[1]
    const { cartId } = JSON.parse(await redis.get(sessionKey))
    const { rows: [cart] } = await db.query(`select c.currency_code, r.currency_code as region_currency,
      (select array_agg(country.iso_2) from region_country country where country.region_id = r.id) as countries
      from cart c join region r on r.id = c.region_id where c.id = $1`, [cartId])
    assert.deepEqual({ ...cart, countries: [...cart.countries].sort() }, { currency_code: 'usd', region_currency: 'usd', countries: ['ph'] })
    const line = async () => (await db.query('select id, quantity, unit_price::numeric as unit from cart_line_item where cart_id = $1 and deleted_at is null', [cartId])).rows
    const [first] = await line()
    assert.equal(Number(first.quantity), 2)
    assert.equal(Number(first.unit), 12.34)
    assert.match((await post('/store/cart/action', { action: 'update', line_id: first.id, quantity: '3' }, cookie)).headers.get('location'), /notice=updated$/)
    assert.match(await get('/store/cart', cookie), /USD\s37\.02/)
    assert.equal(Number((await line())[0].quantity), 3)
    assert.match((await add('usd', '1', cookie)).headers.get('location'), /notice=updated$/)
    assert.equal(Number((await line())[0].quantity), 4, 'the same variant line keeps its quantity')
    assert.match(await get('/store/cart', cookie), /USD\s49\.36/)

    const { encrypt } = await import('../apps/storefront/node_modules/@auth0/nextjs-auth0/dist/server/cookies.js')
    const now = Math.floor(Date.now() / 1000)
    const accountSession = await encrypt({ user: { sub: 'fixture-buyer' }, internal: { sid: 'fixture-session', createdAt: now } }, sessionSecret, now + 60)
    const accountPage = await get('/store/account', cookie + '; merqloom_store_account=' + accountSession)
    assert.equal(accountPage.match(/USD\s49\.36/g)?.length, 2, 'line and subtotal in native USD on the account summary')
    assert.doesNotMatch(accountPage, /PHP\s/)

    // Medusa gives a cart in a single-country region a country-only address at creation, so compare snapshots.
    const cartRow = async () => (await db.query(`select c.completed_at, c.email, c.updated_at, c.shipping_address_id,
      a.address_1, a.first_name, a.country_code from cart c left join cart_address a on a.id = c.shipping_address_id where c.id = $1`, [cartId])).rows[0]
    const beforeCheckout = await cartRow()
    assert.deepEqual({ ...beforeCheckout, updated_at: undefined, shipping_address_id: undefined },
      { completed_at: null, email: null, updated_at: undefined, shipping_address_id: undefined, address_1: null, first_name: null, country_code: 'ph' })
    const page = await fetch(origin + '/store/checkout', { redirect: 'manual', headers: { cookie } })
    assert.ok([303, 307, 308].includes(page.status), 'checkout page redirects')
    assert.equal(new URL(page.headers.get('location'), origin).pathname, '/store/account')
    for (const fields of [{ action: 'prepare', email: 'receipt@example.test', first_name: 'Fixture', last_name: 'Buyer',
      address_1: '1 Sample Road', city: 'Makati', postal_code: '1200' }, { action: 'complete' }]) {
      const response = await checkout(fields, cookie)
      assert.equal(new URL(response.headers.get('location'), origin).pathname, '/store/account', fields.action + ' redirects to account')
    }
    assert.deepEqual(await cartRow(), beforeCheckout, 'checkout wrote nothing to the cart or its address')
    assert.equal((await db.query('select count(*)::int as n from order_cart where cart_id = $1', [cartId])).rows[0].n, 0)
    assert.deepEqual(await count(), before, 'no order, payment, collection or reservation was created')
    assert.equal(JSON.parse(await redis.get(sessionKey)).phase, 'open')
  }))
