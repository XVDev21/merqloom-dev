import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { stripTypeScriptTypes } from 'node:module'

async function sessionFixture() {
  const token = 'a'.repeat(64)
  const values = new Map()
  const redis = {
    get: async key => values.get(key) ?? null,
    mget: async (...keys) => keys.map(key => values.get(key) ?? null),
    set: async (key, value) => { values.set(key, value); return 'OK' },
    del: async key => Number(values.delete(key)),
    exists: async key => Number(values.has(key)),
    eval: async (_script, _count, key, marker, value) => {
      values.set(key, value)
      return values.has(marker) ? 0 : 1
    },
  }
  const name = '__receiptFixture'
  globalThis[name] = { redis, token }
  const source = await readFile(new URL('../apps/storefront/src/app/store/session.ts', import.meta.url), 'utf8')
  const executable = source.replace("import 'server-only'", '')
    .replace("import { cookies } from 'next/headers'", `const cookies = async () => ({get: () => ({value:globalThis.${name}.token})})`)
    .replace("import Redis from 'ioredis'", `const Redis = class { constructor() { return globalThis.${name}.redis } }`)
    .replace('  if (!process.env.MERQLOOM_REDIS_URL)', '  if (false)').replace('    client.on(', '    client.on?.(')
  delete globalThis.merqloomRedis
  const data = Buffer.from(stripTypeScriptTypes(executable) + '\n// ' + Math.random()).toString('base64')
  const sessionModule = 'data:text/javascript;base64,' + data
  const store = await import(sessionModule)
  const ownershipSource = await readFile(new URL('../apps/storefront/src/app/store/account/ownership.ts', import.meta.url), 'utf8')
  const ownershipCode = ownershipSource.replace("import 'server-only'", '')
    .replace("import { getCart, type Cart } from '../cart-native'", '')
    .replace("from '../session'", 'from ' + JSON.stringify(sessionModule))
  const ownership = await import('data:text/javascript;base64,' + Buffer.from(stripTypeScriptTypes(ownershipCode)).toString('base64'))
  return { store, ownership, token, values }
}

const pending = (expiresAt = Date.now() / 1000 + 600) => ({
  phase: 'completing', cartId: 'cart_private_fixture', account: { subject: 'buyer-a', expiresAt, state: 'linked' },
})

test('an expired linked pending cart is hidden and a stale writer preserves recovery only', async () => {
  const { store, token, values } = await sessionFixture()
  const session = pending(1)
  await store.saveSession(token, session)
  const before = await store.readSession()
  assert.equal(before.session?.cartId, undefined)
  session.phase = 'complete'
  session.order = { displayId: 17, total: 460 }
  await store.saveSession(token, session)
  assert.equal((await store.readSession()).session?.order, undefined)
  assert.equal(JSON.parse(values.get(store.sessionKey(token))).order.total, 460)
})

test('logout tombstone excludes late completion and keeps never-signed-in guest recovery', async () => {
  const { store, ownership, token, values } = await sessionFixture()
  const session = pending()
  await store.saveSession(token, session)
  assert.equal((await store.readSession()).session?.cartId, session.cartId)
  const oldCookie = { cookies: { get: () => ({ value: token }) } }
  const settings = {
    MERQLOOM_C1_CART_TRANSFER_PROOF:'yes', MERQLOOM_C1_BINDING_SECRET:'b'.repeat(64),
    MERQLOOM_C1_BINDING_ISSUER:'https://buyer.example.test/', MERQLOOM_C1_BINDING_STORE:'store_fixture',
    MERQLOOM_C1_BINDING_CHANNEL:'sc_fixture', MEDUSA_BACKEND_URL:'http://unused.example.test',
    AUTH0_DOMAIN:'buyer.example.test',
  }
  Object.assign(process.env, settings)
  const sdkResponse = { cookies: { delete: () => {} } }
  if (ownership.buyerSignedOut.length === 3) await ownership.buyerSignedOut(oldCookie, sdkResponse, 'sid-a')
  else await ownership.buyerSignedOut(oldCookie, 'sid-a')
  assert.equal((await store.readSession()).session?.cartId, undefined)
  await store.saveSession(token, { ...session, phase: 'complete', order: { displayId: 31 } })
  assert.equal((await store.readSession()).session?.order, undefined)
  assert.equal(JSON.parse(values.get(store.sessionKey(token))).order.displayId, 31)
  const guest = 'b'.repeat(64)
  globalThis.__receiptFixture.token = guest
  await store.saveSession(guest, { phase: 'completing', cartId: 'cart_guest_fixture' })
  const guestCookie = { cookies: { get: () => ({ value: guest }) } }
  if (ownership.buyerSignedOut.length === 3) await ownership.buyerSignedOut(guestCookie, sdkResponse, undefined)
  else await ownership.buyerSignedOut(guestCookie, undefined)
  for (const name of Object.keys(settings)) delete process.env[name]
  assert.equal((await store.readSession()).session?.cartId, 'cart_guest_fixture')
})
