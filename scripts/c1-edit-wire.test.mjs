// Offline checks for the login stand-in injected into the owner-edit browser journeys. No browser and no network: a fake
// context records its route, and a fake route answers the authorize redirect the way the synthetic issuer would.
import assert from 'node:assert/strict'
import test from 'node:test'
import { injectWire, wire } from './c1-edit-wire.mjs'

const authorize = 'https://buyer.example.test/authorize?redirect_uri=' +
  encodeURIComponent('http://127.0.0.1:8000/store/account/auth/callback') + '&state=S1&nonce=N1'

async function login(identity, location = authorize) {
  globalThis.QA = { run: 'r1' }
  const routes = []
  const context = { identity, route: async (matcher, handler) => routes.push({ matcher, handler }) }
  await wire(context)
  const entry = routes.find(route => route.matcher({ pathname: '/store/account/auth/login' }))
  assert.ok(entry, 'the login route is registered')
  const fulfilled = []
  await entry.handler({
    fetch: async () => ({ headers: () => ({ location }) }),
    fulfill: async options => fulfilled.push(options),
  })
  assert.equal(fulfilled.length, 1, 'the login is answered once')
  return new URL(fulfilled[0].headers.location)
}

test('a signed-out context is refused with access_denied and no code', async () => {
  const back = await login(null)
  assert.equal(back.searchParams.get('error'), 'access_denied')
  assert.equal(back.searchParams.get('code'), null)
  assert.equal(back.searchParams.get('state'), 'S1')
})

test('a context with an identity signs in with that identity under the run id, and no error', async () => {
  const back = await login('c1edit-owner')
  const padded = back.searchParams.get('code').replace(/-/g, '+').replace(/_/g, '/')
  const claims = JSON.parse(Buffer.from(padded + '='.repeat((4 - padded.length % 4) % 4), 'base64').toString('utf8'))
  assert.deepEqual(claims, { sub: 'r1|c1edit-owner', email: 'r1-c1edit-owner@example.test', nonce: 'N1' })
  assert.equal(back.searchParams.get('error'), null)
  assert.equal(back.searchParams.get('state'), 'S1')
})

test('a login that does not go to the synthetic issuer is refused, not answered', async () => {
  await assert.rejects(login('c1edit-owner', 'https://accounts.example.com/authorize?redirect_uri=x&state=S1&nonce=N1'),
    /synthetic issuer/)
})

test('sign out is answered with the post-logout return address the issuer names', async () => {
  globalThis.QA = { run: 'r1' }
  const routes = []
  const context = { identity: 'c1edit-owner', route: async (matcher, handler) => routes.push({ matcher, handler }) }
  await wire(context)
  const entry = routes.find(route => route.matcher({ pathname: '/store/account/auth/logout' }))
  assert.ok(entry, 'the logout route is registered')
  const fulfilled = []
  const endSession = 'https://buyer.example.test/logout?post_logout_redirect_uri=' +
    encodeURIComponent('http://127.0.0.1:8000/store/account')
  await entry.handler({
    fetch: async () => ({ headers: () => ({ location: endSession }) }),
    fulfill: async options => fulfilled.push(options),
  })
  assert.equal(fulfilled.length, 1)
  assert.equal(fulfilled[0].status, 302)
  assert.equal(fulfilled[0].headers.location, 'http://127.0.0.1:8000/store/account')
})

test('the injected source replaces exactly one marker and is self-contained', () => {
  const body = 'async page => {\n  /* @wire */\n  return 1\n}'
  const injected = injectWire(body)
  assert.ok(!injected.includes('/* @wire */'))
  assert.ok(injected.includes('async function wire(context)'))
  assert.throws(() => injectWire('no marker here'), /exactly one/)
  assert.throws(() => injectWire('/* @wire */ /* @wire */'), /exactly one/)
  // The injected function must parse on its own, since it runs as source in the browser.
  assert.equal(typeof new Function('return (' + wire.toString() + ')')(), 'function')
})
