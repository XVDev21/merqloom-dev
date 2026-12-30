// AUTH-02 (#179 F1): in the default account mode an explicit shopper sign-out disconnects the browser's cart, so the next
// person in the same browser starts with nothing. Native data and account ownership are untouched, a browser that never signed
// in keeps its guest cart, and the proof mode behaves as before. Offline: the real session.ts and ownership.ts over an
// in-memory Redis.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createRequire, stripTypeScriptTypes } from 'node:module'

const proofSettings = {
  MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:'b'.repeat(64), MERQLOOM_C1_BINDING_ISSUER:'https://buyer.example.test/',
  MERQLOOM_C1_BINDING_STORE:'store_fixture', MERQLOOM_C1_BINDING_CHANNEL:'sc_fixture', MEDUSA_BACKEND_URL:'http://unused.example.test',
  AUTH0_DOMAIN:'buyer.example.test',
}
const proofNames = [...Object.keys(proofSettings), 'APP_BASE_URL', 'AUTH0_CLIENT_ID', 'AUTH0_CLIENT_SECRET', 'AUTH0_SECRET']

async function withEnv(values, run) {
  const saved = Object.fromEntries(proofNames.map(name => [name, process.env[name]]))
  for (const name of proofNames) { if (values[name] === undefined) delete process.env[name]; else process.env[name] = values[name] }
  try { return await run() } finally {
    for (const name of proofNames) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name] }
  }
}

// The real session.ts and ownership.ts, with cookies and Redis replaced by an in-memory fixture. failing makes every Redis
// call reject, as an outage would.
async function fixture() {
  const token = 'a'.repeat(64)
  const values = new Map()
  const calls = []
  const state = { failing:false }
  const answer = (name, work) => async (...args) => { calls.push([name, ...args]); if (state.failing) throw new Error('down'); return work(...args) }
  const redis = {
    get:answer('get', async key => values.get(key) ?? null),
    mget:answer('mget', async (...keys) => keys.map(key => values.get(key) ?? null)),
    set:answer('set', async (key, value, ...options) => { if (options.includes('NX') && values.has(key)) return null; values.set(key, value); return 'OK' }),
    del:answer('del', async key => Number(values.delete(key))),
    exists:answer('exists', async key => Number(values.has(key))),
    eval:answer('eval', async (_script, _count, key, _marker, value) => { values.set(key, value); return 1 }),
  }
  const name = '__auth02Fixture' + Math.random().toString(36).slice(2)
  globalThis[name] = { redis, token }
  const source = await readFile(new URL('../apps/storefront/src/app/store/session.ts', import.meta.url), 'utf8')
  const executable = source.replace("import 'server-only'", '')
    .replace("import { cookies } from 'next/headers'", `const cookies = async () => ({get: () => (globalThis.${name}.token ? {value:globalThis.${name}.token} : undefined),set: (_key, value) => { globalThis.${name}.token = value },delete: () => { globalThis.${name}.token = undefined }})`)
    .replace("import Redis from 'ioredis'", `const Redis = class { constructor() { return globalThis.${name}.redis } }`)
    .replace('  if (!process.env.MERQLOOM_REDIS_URL)', '  if (false)').replace('    client.on(', '    client.on?.(')
  delete globalThis.merqloomRedis
  const sessionModule = 'data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(executable) + '\n// ' + Math.random()).toString('base64')
  const store = await import(sessionModule)
  const ownershipSource = await readFile(new URL('../apps/storefront/src/app/store/account/ownership.ts', import.meta.url), 'utf8')
  const ownershipCode = ownershipSource.replace("import 'server-only'", '')
    .replace("import { getCart, type Cart } from '../cart-native'", 'const getCart = async () => { throw new Error("no native read expected") }')
    .replace("from '../session'", 'from ' + JSON.stringify(sessionModule))
  const ownership = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(ownershipCode) + '\n// ' + Math.random()).toString('base64'))
  const browser = token => ({ cookies:{ get:name => name === 'merqloom_session' && token !== undefined ? { value:token } : undefined } })
  return { store, ownership, token, values, calls, state, browser, cookie:globalThis[name] }
}

const cart = { phase:'open', cartId:'cart_fixture_desk_tray' }

test('default mode: an explicit sign-out disconnects the browser cart, and nothing in the store is deleted', async () => {
  await withEnv({}, async () => {
    const { store, ownership, token, values, calls, browser } = await fixture()
    assert.equal(ownership.ownershipEnabled(), false)
    await store.saveSession(token, cart)
    assert.equal((await store.readSession()).session?.cartId, cart.cartId)
    assert.equal(await ownership.buyerSignedOut(browser(token), 'sid-default'), true)
    // The browser no longer reaches the cart: no session, no token, and the cart page has nothing to show.
    const after = await store.readSession()
    assert.equal(after.session, undefined)
    assert.equal(after.token, undefined)
    assert.equal(after.detached, true)
    // Native data and the stored session are kept; only the marker was added. No delete reached Redis.
    assert.equal(JSON.parse(values.get(store.sessionKey(token))).cartId, cart.cartId)
    assert.ok(!calls.some(([name]) => name === 'del'), JSON.stringify(calls))
  })
})

test('default mode: a late write to the old session after sign-out does not reconnect it', async () => {
  await withEnv({}, async () => {
    const { store, ownership, token, browser } = await fixture()
    await store.saveSession(token, cart)
    await ownership.buyerSignedOut(browser(token), 'sid-default')
    // A cart action that read the session before the sign-out finishes after it.
    await store.saveSession(token, { ...cart, phase:'ready', reviewed:{ currency:'usd', total:1850 } })
    const after = await store.readSession()
    assert.equal(after.session, undefined)
    assert.equal(after.detached, true)
    assert.equal(await store.browserSessionActive(token), false)
  })
})

test('default mode: a browser that never signed in keeps its guest cart; nothing to disconnect is not an error', async () => {
  await withEnv({}, async () => {
    const { store, ownership, token, browser } = await fixture()
    await store.saveSession(token, cart)
    // No sign-in session: a link to the sign-out route cannot discard a guest cart.
    assert.equal(await ownership.buyerSignedOut(browser(token), undefined), undefined)
    assert.equal((await store.readSession()).session?.cartId, cart.cartId)
    // Signed in, but no cart cookie or a malformed one: nothing happens.
    for (const value of [undefined, 'not-a-token', 'A'.repeat(64)]) {
      assert.equal(await ownership.buyerSignedOut(browser(value), 'sid-default'), undefined, String(value))
    }
    assert.equal((await store.readSession()).session?.cartId, cart.cartId)
  })
})

test('default mode: a current sign-in whose ID token named no sid still disconnects the cart', async () => {
  await withEnv({}, async () => {
    const { store, ownership, token, browser } = await fixture()
    await store.saveSession(token, cart)
    // The SDK stores sid '' when the ID token has none (auth-client.js: claims.sid || ""); auth0.ts passes it as ''.
    assert.equal(await ownership.buyerSignedOut(browser(token), ''), true)
    assert.equal((await store.readSession()).detached, true)
  })
})

test('default mode: when the session store fails, the sign-out still drops the cart cookie and does not throw', async () => {
  await withEnv({}, async () => {
    const { store, ownership, token, state, browser } = await fixture()
    await store.saveSession(token, cart)
    state.failing = true
    // true tells the sign-out handler to delete the browser's cart cookie (auth0.ts cleanup).
    assert.equal(await ownership.buyerSignedOut(browser(token), 'sid-default'), true)
  })
})

test('proof mode is unchanged: the sign-in is revoked and only an account session is disconnected', async () => {
  await withEnv(proofSettings, async () => {
    const { store, ownership, token, values, browser } = await fixture()
    assert.equal(ownership.ownershipEnabled(), true)
    // A guest cart in proof mode is not an account session: revoked sign-in, cart kept.
    await store.saveSession(token, cart)
    assert.equal(await ownership.buyerSignedOut(browser(token), 'sid-proof'), undefined)
    assert.ok([...values.keys()].some(key => key.startsWith('merqloom:buyer:revoked:')))
    assert.equal((await store.readSession()).session?.cartId, cart.cartId)
    // An account session is disconnected.
    await store.saveSession(token, { ...cart, account:{ subject:'s', expiresAt:Date.now() / 1000 + 600, state:'linked' } })
    assert.equal(await ownership.buyerSignedOut(browser(token), 'sid-proof-2'), true)
    assert.equal((await store.readSession()).detached, true)
  })
})

// The real sign-out handler (auth0.ts) over the real ownership.ts and session.ts, with a stand-in Auth0 SDK.
const storefront = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const auth0Settings = { APP_BASE_URL:'https://shop.example.test', AUTH0_DOMAIN:'buyer.example.test', AUTH0_CLIENT_ID:'c',
  AUTH0_CLIENT_SECRET:'s', AUTH0_SECRET:'a'.repeat(64) }

async function signOut({ read, sdkCookies = [], cart = 'a'.repeat(64), sdk = 'ok', proof = false }) {
  return await withEnv({ ...(proof ? proofSettings : {}), ...auth0Settings }, async () => {
    const parts = await fixture()
    await parts.store.saveSession(parts.token, { ...cartFixture, ...(proof && cart === 'account' && {
      account:{ subject:'s', expiresAt:Date.now() / 1000 + 600, state:'linked' } }) })
    const cartToken = cart === 'account' ? parts.token : cart === 'absent' ? undefined : cart
    const seen = { middleware:0, deleted:[] }
    class NextResponse {
      constructor(_body, init = {}) {
        this.status = init.status ?? 200
        this.headers = new Headers(init.headers)
        this.cookies = { getAll:() => [], set() {}, delete:name => seen.deleted.push(name) }
      }
    }
    class NextRequest { constructor(url, init) { this.nextUrl = new URL(url); this.headers = init?.headers } }
    class Auth0Client {
      async getSession() {
        if (read === 'error') throw new Error('unreadable session cookie')
        return read === 'none' ? null : { user:{ sub:'fixture' }, internal:{ sid:read, createdAt:1 } }
      }
      async middleware() {
        seen.middleware++
        if (sdk === 'throws') throw new Error('provider unreachable')
        return new NextResponse(null, { status:sdk === 'fails' ? 500 : 302, headers:{ location:'https://buyer.example.test/v2/logout' } })
      }
    }
    const ts = storefront('typescript')
    const source = await readFile(new URL('../apps/storefront/src/app/store/account/auth0.ts', import.meta.url), 'utf8')
    const compiled = ts.transpileModule(source, { compilerOptions:{ module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022 } })
    const modules = { 'server-only':{}, 'next/headers':{}, '../../active-session':{ otherActorHome:async () => null }, '@auth0/nextjs-auth0/server':{ Auth0Client }, 'node:async_hooks':storefront('node:async_hooks'),
      'next/server':{ NextRequest, NextResponse }, '../session':parts.store, './ownership':parts.ownership,
      './return-path':{ shopperReturn:value => value } }
    const exports = {}
    new Function('exports', 'require', 'module', compiled.outputText)(exports, name => {
      assert.ok(Object.hasOwn(modules, name), 'unexpected import ' + name)
      return modules[name]
    }, { exports })
    const jar = new Map([...sdkCookies.map(name => [name, 'sdk']), ...(cartToken === undefined ? [] : [['merqloom_session', cartToken]])])
    const url = new URL('/store/account/auth/logout', auth0Settings.APP_BASE_URL)
    const response = await exports.handleBuyerAuth({ nextUrl:url, method:'GET', headers:new Headers({ host:url.host }),
      cookies:{ get:name => jar.has(name) ? { name, value:jar.get(name) } : undefined,
        getAll:() => [...jar].map(([name, value]) => ({ name, value })) } })
    parts.cookie.token = cartToken === 'a'.repeat(64) || cart === 'account' ? parts.token : undefined
    const after = await parts.store.readSession()
    const revoked = [...parts.values.keys()].some(key => key.startsWith('merqloom:buyer:revoked:'))
    return { response, seen, after, revoked, kept:after.session?.cartId === cartFixture.cartId }
  })
}
const cartFixture = cart

test('handler: a current sign-in, with or without a sid, disconnects the cart and drops the cart cookie', async () => {
  for (const read of ['sid-current', '']) {
    const { response, seen, after } = await signOut({ read, sdkCookies:['merqloom_store_account'] })
    assert.deepEqual(seen.deleted, ['merqloom_session'], read)
    assert.equal(after.detached, true, read)
    assert.equal(seen.middleware, 1, 'the SDK still signs the identity out')
    assert.equal(response.status, 302)
  }
})

test('handler: an unreadable sign-in session with the sign-in cookie still disconnects the cart, without claiming more', async () => {
  for (const sdkCookies of [['merqloom_store_account'], ['merqloom_store_account__0', 'merqloom_store_account__1'], ['merqloom_store_account.0']]) {
    const { response, seen, after } = await signOut({ read:'error', sdkCookies })
    assert.deepEqual(seen.deleted, ['merqloom_session'], sdkCookies.join())
    assert.equal(after.detached, true, sdkCookies.join())
    // The handler answers whatever the SDK's own sign-out answered; it reports no identity result of its own.
    assert.equal(seen.middleware, 1)
    assert.equal(response.status, 302)
  }
})

test('handler: no session read while the sign-in cookie is still sent (damaged or expired) disconnects the cart, without claiming more', async () => {
  // Addendum A: the cookie is only a cleanup signal. No sid is revoked and the response is the SDK's own.
  for (const sdkCookies of [['merqloom_store_account'], ['merqloom_store_account__0'], ['merqloom_store_account__0', 'merqloom_store_account__1'], ['merqloom_store_account.0']]) {
    const { response, seen, after, revoked } = await signOut({ read:'none', sdkCookies })
    assert.deepEqual(seen.deleted, ['merqloom_session'], sdkCookies.join())
    assert.equal(after.detached, true, sdkCookies.join())
    assert.equal(revoked, false)
    assert.equal(seen.middleware, 1)
    assert.equal(response.status, 302)
  }
})

test('handler: a genuine guest keeps the cart: no session and no sign-in cookie, or only look-alike names', async () => {
  const lookAlikes = ['merqloom_store_accounts', 'merqloom_store_account__', 'merqloom_store_account__x', 'merqloom_store_account_0', 'xmerqloom_store_account', 'other__0']
  for (const [read, sdkCookies] of [['none', []], ['none', lookAlikes], ['error', []], ['error', lookAlikes]]) {
    const { seen, after, kept } = await signOut({ read, sdkCookies })
    assert.deepEqual(seen.deleted, [], read + ' ' + sdkCookies.join())
    assert.equal(kept, true, read + ' ' + sdkCookies.join())
    assert.notEqual(after.detached, true)
  }
})

test('handler: when the SDK sign-out fails or throws, the cart is still disconnected and the shopper is sent to recovery', async () => {
  for (const sdk of ['fails', 'throws']) {
    for (const read of ['sid-current', 'error']) {
      const { response, seen, after } = await signOut({ read, sdk, sdkCookies:['merqloom_store_account'] })
      assert.deepEqual(seen.deleted, ['merqloom_session'], sdk + ' ' + read)
      assert.equal(after.detached, true)
      assert.equal(response.status, 303)
      assert.equal(new URL(response.headers.get('location')).pathname + new URL(response.headers.get('location')).search, '/store/account?error=auth')
    }
  }
})

test('handler: the sign-in cookie it looks for is the one the SDK is configured to write', async () => {
  const source = await readFile(new URL('../apps/storefront/src/app/store/account/auth0.ts', import.meta.url), 'utf8')
  assert.equal(source.match(/const accountCookie = '([^']+)'/)[1], source.match(/cookie:\{name:'([^']+)'/)[1])
  assert.ok(source.includes('accountCookiePart = /^' + source.match(/const accountCookie = '([^']+)'/)[1] + '(?:__|\\.)\\d+$/'))
})

test('handler: a missing or malformed cart cookie is left alone', async () => {
  for (const cart of ['absent', 'not-a-token']) {
    const { seen } = await signOut({ read:'sid-current', sdkCookies:['merqloom_store_account'], cart })
    assert.deepEqual(seen.deleted, [], String(cart))
  }
})

test('handler, proof mode unchanged: an unreadable or absent session revokes nothing, and a guest cart is kept', async () => {
  for (const read of ['error', 'none']) {
    const unreadable = await signOut({ read, sdkCookies:['merqloom_store_account'], proof:true })
    assert.equal(unreadable.revoked, false, read)
    assert.equal(unreadable.kept, true, read)
    assert.deepEqual(unreadable.seen.deleted, [], read)
  }
  const current = await signOut({ read:'sid-current', sdkCookies:['merqloom_store_account'], proof:true, cart:'account' })
  assert.equal(current.revoked, true)
  assert.deepEqual(current.seen.deleted, ['merqloom_session'])
  assert.equal(current.after.detached, true)
})
