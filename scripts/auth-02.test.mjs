// AUTH-02 (#179 F1): in the default account mode an explicit shopper sign-out disconnects the browser's cart, so the next
// person in the same browser starts with nothing. Native data and account ownership are untouched, a browser that never signed
// in keeps its guest cart, and the proof mode behaves as before. Offline: the real session.ts and ownership.ts over an
// in-memory Redis.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { stripTypeScriptTypes } from 'node:module'

const proofSettings = {
  MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:'b'.repeat(64), MERQLOOM_C1_BINDING_ISSUER:'https://buyer.example.test/',
  MERQLOOM_C1_BINDING_STORE:'store_fixture', MERQLOOM_C1_BINDING_CHANNEL:'sc_fixture', MEDUSA_BACKEND_URL:'http://unused.example.test',
  AUTH0_DOMAIN:'buyer.example.test',
}
const proofNames = Object.keys(proofSettings)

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

test('the sign-out handler passes the current sign-in and deletes the cart cookie when told to', async () => {
  const source = await readFile(new URL('../apps/storefront/src/app/store/account/auth0.ts', import.meta.url), 'utf8')
  // A current session passes its sid, '' when it has none; no session passes undefined.
  assert.match(source, /if \(path === buyerRoutes\.logout\) \{\n\s+const session = await auth\.getSession\(request\)\.catch\(\(\) => null\)\n(?:\s+\/\/[^\n]*\n)*\s+disconnected = Boolean\(await buyerSignedOut\(request, session \? session\.internal\?\.sid \?\? '' : undefined\)\)/)
  assert.match(source, /if \(disconnected\) response\.cookies\.delete\(sessionCookie\)/)
  // Every way out of the handler goes through the cleanup, including a failed sign-out.
  const body = source.slice(source.indexOf('export async function handleBuyerAuth'))
  const exits = body.slice(body.indexOf('try {')).match(/return [^\n]+/g)
  assert.ok(exits.every(line => line.startsWith('return cleanup(')), exits.join(' | '))
})
