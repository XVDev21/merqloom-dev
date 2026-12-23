// MG-I: merchant Google entry, end to end over HTTP with no JavaScript (docs/handoffs/MERCHANT-GOOGLE.md, Amendment 1).
// Runs only inside the guarded disposable runner (scripts/merchant-google-runner.mjs --integrated) against the built
// storefront, the production backend and the synthetic merchant issuer (scripts/test-fixtures/merchant-oidc.mjs).
// MG_FLOW_STAGE selects:
//   off | partial  storefront without (complete) merchant Google settings: both routes refuse before any provider call
//   on             start, alias and host rules, new and returning merchants, refusals, cancel, replay, state and browser
//                  binding, concurrency, cookie isolation, password independence, already signed in, no global logout
//   switch-off     both services restarted without the switch: existing Google sessions end, passwords continue
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const stage = process.env.MG_FLOW_STAGE
const require = createRequire(new URL('../apps/storefront/package.json', import.meta.url))
const canonical = new URL(process.env.MG_FLOW_ORIGIN ?? 'http://localhost:8000')
const alias = new URL(canonical.href.replace('//localhost:', '//127.0.0.1:'))
const backend = 'http://127.0.0.1:19000'
const issuer = 'https://merchant-issuer.test'
const callbackPath = '/merchant-auth/callback'
const links = { returning:'Continue as returning merchant', unknown:'Continue as new merchant', stale:'Stale sign-in',
  wrongProvider:'Use another provider', unverified:'Unverified email', cancel:'Cancel' }
const saved = '/tmp/mg-flow-state.json'
const markers = '/tmp/mg-flow-markers.txt'
const buyerCookies = { merqloom_store_account:'buyer-fixture', merqloom_checkout_session:'f'.repeat(64) }

function guard() {
  assert.equal(process.env.MG_API_DISPOSABLE, 'yes', 'run only in the disposable MG runner')
  assert.equal(new URL(process.env.DATABASE_URL ?? 'invalid:').pathname, '/mq_mg_api', 'select the disposable MG database')
  assert.equal(process.env.MERQLOOM_TEST_DISPOSABLE, 'yes')
  assert.equal(canonical.origin, 'http://localhost:8000', 'the runner pins the canonical loopback origin')
}
async function marked() {
  guard()
  const { Client } = require('pg')
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  try {
    const marker = await db.query("select current_setting('merqloom.mg_api', true) as marker")
    assert.equal(marker.rows[0].marker, 'enabled', 'the database must be marked disposable before any write')
  } finally { await db.end() }
}

// Raw HTTP so the Host header and every Set-Cookie line are exactly what the browser would see.
function fetchRaw(target, { cookies = {}, method = 'GET', host } = {}) {
  const url = new URL(target)
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest
  const cookie = Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ')
  return new Promise((resolve, reject) => {
    const req = send(url, { method, headers:{ ...(cookie && { cookie }), ...(host && { host }) }, timeout:20000 }, res => {
      const chunks = []
      res.on('data', chunk => chunks.push(chunk))
      // Next relativizes a same-origin Location, so compare the address the browser would actually follow.
      const location = res.headers.location ? new URL(res.headers.location, url).href : undefined
      res.on('end', () => resolve({ status:res.statusCode, headers:res.headers, location, setCookies:res.headers['set-cookie'] ?? [],
        body:Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', reject)
    req.end()
  })
}
function parseCookie(line) {
  const [pair, ...attributes] = line.split(';').map(part => part.trim())
  const index = pair.indexOf('=')
  const attrs = Object.fromEntries(attributes.map(part => { const [k, ...v] = part.split('='); return [k.toLowerCase(), v.join('=') || true] }))
  const removed = attrs['max-age'] === '0' || (attrs.expires && Date.parse(attrs.expires) <= Date.now())
  return { name:pair.slice(0, index), value:pair.slice(index + 1), attrs, removed }
}
function absorb(jar, response) {
  for (const line of response.setCookies) {
    const cookie = parseCookie(line)
    if (cookie.removed) delete jar[cookie.name]
    else jar[cookie.name] = cookie.value
  }
}
const names = response => response.setCookies.map(line => parseCookie(line).name)
const stats = async () => JSON.parse((await fetchRaw(issuer + '/fixture/stats')).body)

async function start(jar) {
  const response = await fetchRaw(canonical.origin + '/merchant-auth/google', { cookies:jar })
  absorb(jar, response)
  return response
}
async function authorize(jar) {
  const started = await start(jar)
  assert.ok([302, 303, 307].includes(started.status), 'start redirects to the issuer, got ' + started.status)
  const location = new URL(started.location)
  assert.equal(location.origin, issuer)
  const page = await fetchRaw(location.href)
  assert.equal(page.status, 200, 'the issuer accepted the authorization request')
  const choices = {}
  for (const [, href, text] of page.body.matchAll(/<a href="([^"]+)">([^<]+)<\/a>/g)) choices[text] = href.replaceAll('&amp;', '&')
  return { started, location, choices }
}
async function finish(jar, href) {
  const response = await fetchRaw(href, { cookies:jar })
  absorb(jar, response)
  return response
}
async function google(kind, jar = {}) {
  const { started, location, choices } = await authorize(jar)
  const response = await finish(jar, choices[links[kind]])
  return { jar, started, location, response, href:choices[links[kind]] }
}
const applicantToken = async jar => {
  const Redis = require('ioredis')
  const redis = new Redis(process.env.MERQLOOM_REDIS_URL, { maxRetriesPerRequest:1 })
  try { return await redis.get('merqloom:applicant:session:' + jar.merqloom_applicant) } finally { redis.disconnect() }
}
async function applicant(jar) {
  const token = await applicantToken(jar)
  assert.ok(token, 'an opaque applicant session exists')
  const response = await fetch(backend + '/merchant/applicant', { headers:{ authorization:'Bearer ' + token } })
  assert.equal(response.status, 200)
  return (await response.json()).applicant
}
function signedIn(response) {
  assert.equal(response.status, 303)
  assert.equal(response.location, canonical.origin + '/onboarding')
  assert.match(response.headers['cache-control'] ?? '', /private, no-store/)
  const session = response.setCookies.map(parseCookie).find(cookie => cookie.name === 'merqloom_applicant')
  assert.ok(session && /^[a-f0-9]{64}$/.test(session.value), 'a new opaque applicant session')
  assert.equal(session.attrs.httponly, true)
  assert.equal(session.attrs.path, '/')
  assert.equal(String(session.attrs.samesite).toLowerCase(), 'lax')
  assertNoSdkSession(response)
  return session.value
}
function refused(response, code) {
  assert.equal(response.status, 303)
  assert.equal(response.location, canonical.origin + '/sign-in?error=' + code)
  assert.ok(!names(response).includes('merqloom_applicant'), 'no session on failure')
  assertNoSdkSession(response)
}
function assertNoSdkSession(response) {
  for (const cookie of response.setCookies.map(parseCookie)) {
    assert.ok(cookie.name.startsWith('merqloom_merchant_tx_') || cookie.name === 'merqloom_applicant',
      'only transaction cleanup and the applicant session may be set, saw ' + cookie.name)
    if (cookie.name.startsWith('merqloom_merchant_tx_')) assert.ok(cookie.removed, 'the transaction cookie is only cleared here')
  }
}
async function onboarding(jar) {
  const response = await fetchRaw(canonical.origin + '/onboarding', { cookies:jar })
  return response
}
function remember(...values) {
  writeFileSync(markers, values.join('\n') + '\n', { flag:'a' })
}

test('MG-I flow: guarded disposable runtime', { skip:!stage }, async () => {
  await marked()
  assert.ok(['off', 'partial', 'on', 'switch-off'].includes(stage), 'unknown stage ' + stage)
  assert.equal((await stats()).logout, 0)
})

for (const disabled of ['off', 'partial']) {
  test(`MG-I ${disabled}: both routes refuse before any provider call and set no cookie`, { skip:stage !== disabled }, async () => {
    guard()
    const before = await stats()
    for (const path of ['/merchant-auth/google', callbackPath + '?code=x&state=y']) {
      for (const origin of [canonical.origin, alias.origin]) {
        const response = await fetchRaw(origin + path)
        assert.equal(response.status, 303)
        assert.equal(response.location, origin + '/sign-in?error=unavailable', 'stays on the origin in use')
        assert.deepEqual(response.setCookies, [])
        assert.match(response.headers['cache-control'] ?? '', /private, no-store/)
      }
    }
    assert.deepEqual(await stats(), before, 'the issuer was never contacted')
    const page = await fetchRaw(canonical.origin + '/sign-in')
    assert.equal(page.status, 200)
    assert.ok(!page.body.includes('href="/merchant-auth/google"'), 'no active Google control while unavailable')
  })
}

test('MG-I on: route, method, alias and host rules before any provider call', { skip:stage !== 'on' }, async () => {
  guard()
  const before = await stats()
  const moved = await fetchRaw(alias.origin + '/merchant-auth/google?connection=evil&returnTo=https%3A%2F%2Fevil.example%2F')
  assert.equal(moved.status, 303)
  assert.equal(moved.location, canonical.origin + '/merchant-auth/google', 'exact canonical start, no query forwarded')
  assert.deepEqual(moved.setCookies, [])
  const aliasCallback = await fetchRaw(alias.origin + callbackPath + '?code=x&state=y')
  assert.equal(aliasCallback.status, 303)
  assert.equal(aliasCallback.location, alias.origin + '/sign-in?error=google')
  assert.deepEqual(aliasCallback.setCookies, [])
  for (const host of ['evil.example', 'localhost:9999', 'localhost.evil.example:8000']) {
    for (const path of ['/merchant-auth/google', callbackPath + '?code=x&state=y']) {
      const response = await fetchRaw(canonical.origin + path, { host })
      assert.equal(response.status, 404, `${host}${path} fails closed`)
      assert.deepEqual(response.setCookies, [])
    }
  }
  for (const method of ['POST', 'HEAD', 'PUT']) {
    const response = await fetchRaw(canonical.origin + '/merchant-auth/google', { method })
    assert.equal(response.status, 405)
    assert.equal(response.headers.allow, 'GET')
  }
  for (const path of ['/merchant-auth', '/merchant-auth/start', '/merchant-auth/login', '/merchant-auth/register', '/merchant-auth/logout', '/merchant-auth/profile']) {
    assert.equal((await fetchRaw(canonical.origin + path)).status, 404, path + ' is not served')
  }
  // Amendment 2: /start no longer exists; /sign-in is the only entry page.
  assert.equal((await fetchRaw(canonical.origin + '/start')).status, 404, '/start is gone')
  assert.deepEqual(await stats(), before, 'none of these reached the issuer')
})

test('MG-I on: the start pins interactive Google login on the merchant client and never forwards the query', { skip:stage !== 'on' }, async () => {
  guard()
  const jar = { ...buyerCookies }
  const started = await fetchRaw(canonical.origin + '/merchant-auth/google?prompt=none&max_age=9999&connection=evil&client_id=x&redirect_uri=https%3A%2F%2Fevil.example%2F', { cookies:jar })
  assert.equal(started.status, 307)
  assert.match(started.headers['cache-control'] ?? '', /private, no-store/)
  const location = new URL(started.location)
  assert.equal(location.origin + location.pathname, issuer + '/authorize')
  const q = location.searchParams
  assert.equal(q.get('client_id'), 'merqloom-merchant-disposable')
  assert.equal(q.get('redirect_uri'), canonical.origin + callbackPath)
  assert.equal(q.get('prompt'), 'login')
  assert.equal(q.get('max_age'), '0')
  assert.equal(q.get('connection'), 'google-oauth2')
  assert.equal(q.get('response_type'), 'code')
  assert.equal(q.get('code_challenge_method'), 'S256')
  assert.ok(q.get('state') && q.get('nonce') && q.get('code_challenge'))
  assert.equal(q.get('screen_hint'), null)
  const cookies = started.setCookies.map(parseCookie)
  assert.equal(cookies.length, 1, 'exactly one transaction cookie')
  assert.match(cookies[0].name, /^merqloom_merchant_tx_/)
  assert.equal(cookies[0].attrs.path, '/merchant-auth')
  assert.equal(cookies[0].attrs.httponly, true)
  assert.equal(String(cookies[0].attrs.samesite).toLowerCase(), 'lax')
})

test('MG-I on: concurrent first sign-ins for one Google identity converge on one applicant', { skip:stage !== 'on' }, async () => {
  await marked()
  const flows = await Promise.all([{}, {}].map(async jar => ({ jar, ...(await authorize(jar)) })))
  const responses = await Promise.all(flows.map(flow => finish(flow.jar, flow.choices[links.returning])))
  responses.forEach(signedIn)
  const [first, second] = await Promise.all(flows.map(flow => applicant(flow.jar)))
  assert.equal(first.id, second.id)
  assert.equal(first.email, 'returning@merchant.example.test')
  remember('google-oauth2|fixture-returning', 'returning@merchant.example.test')
  writeFileSync(saved, JSON.stringify({ returning:first.id }))
})

test('MG-I on: a known Google identity resumes its applicant with a rotated session; buyer cookies untouched', { skip:stage !== 'on' }, async () => {
  await marked()
  const { returning } = JSON.parse(readFileSync(saved, 'utf8'))
  const jar = { ...buyerCookies, merqloom_applicant:randomBytes(32).toString('hex') }
  const stale = jar.merqloom_applicant
  const { response } = await google('returning', jar)
  const id = signedIn(response)
  assert.notEqual(id, stale)
  for (const name of Object.keys(buyerCookies)) assert.ok(!names(response).includes(name), name + ' untouched')
  assert.equal((await applicant(jar)).id, returning)
  const again = await google('returning', {})
  assert.notEqual(signedIn(again.response), id, 'every sign-in issues a new session id')
  assert.equal((await applicant(again.jar)).id, returning)
  const page = await onboarding(jar)
  assert.equal(page.status, 200)
  assert.match(page.body, /Awaiting assignment/)
  assert.match(page.body, /returning@merchant\.example\.test/)
  writeFileSync(saved, JSON.stringify({ returning, google:{ merqloom_applicant:jar.merqloom_applicant } }))
})

test('MG-I on: an unknown Google identity creates exactly one waiting applicant', { skip:stage !== 'on' }, async () => {
  await marked()
  const { jar, response } = await google('unknown')
  signedIn(response)
  const created = await applicant(jar)
  assert.match(created.email, /^new-[a-f0-9]{12}@merchant\.example\.test$/)
  remember(created.email)
  const page = await onboarding(jar)
  assert.match(page.body, /Your account is ready\./)
  assert.match(page.body, /Awaiting assignment/)
  // Already signed in: a new start resumes onboarding without switching accounts or contacting the issuer.
  const before = await stats()
  const resumed = await start(jar)
  assert.equal(resumed.status, 303)
  assert.equal(resumed.location, canonical.origin + '/onboarding')
  assert.deepEqual(resumed.setCookies, [])
  assert.deepEqual(await stats(), before)
  assert.equal((await applicant(jar)).id, created.id)
})

test('MG-I on: stale, non-Google and unverified identities and cancellation never create a session', { skip:stage !== 'on' }, async () => {
  guard()
  for (const kind of ['stale', 'wrongProvider', 'unverified']) {
    const { response } = await google(kind)
    refused(response, 'google')
  }
  refused((await google('cancel')).response, 'cancelled')
})

test('MG-I on: replay, tampered state and another browser are refused', { skip:stage !== 'on' }, async () => {
  guard()
  // Replay of a completed callback, with and without the original transaction cookie.
  const jar = {}
  const { choices } = await authorize(jar)
  const transaction = { ...jar }
  signedIn(await finish(jar, choices[links.returning]))
  refused(await fetchRaw(choices[links.returning], { cookies:jar }), 'google')
  refused(await fetchRaw(choices[links.returning], { cookies:transaction }), 'google')
  // Tampered state.
  const tamper = {}
  const flow = await authorize(tamper)
  const href = new URL(flow.choices[links.returning])
  href.searchParams.set('state', 'x' + href.searchParams.get('state'))
  refused(await finish(tamper, href.href), 'google')
  // A callback completed in a different browser (no matching transaction cookie): login CSRF is refused.
  const victim = {}
  const attacker = await authorize({})
  refused(await finish(victim, attacker.choices[links.returning]), 'google')
  assert.ok(!victim.merqloom_applicant)
  // Callback without state or code.
  refused(await fetchRaw(canonical.origin + callbackPath), 'google')
})

test('MG-I on: a same-email password applicant stays a separate account', { skip:stage !== 'on' }, async () => {
  await marked()
  const { returning } = JSON.parse(readFileSync(saved, 'utf8'))
  const json = { 'content-type':'application/json' }
  const credentials = { email:'returning@merchant.example.test', password:'mg-flow-' + randomBytes(8).toString('hex') }
  const registered = await fetch(backend + '/auth/merchant_applicant/merchant-emailpass/register', { method:'POST', headers:json, body:JSON.stringify(credentials) })
  assert.equal(registered.status, 200)
  const { token } = await registered.json()
  const created = await fetch(backend + '/merchant/applicant', { method:'POST', headers:{ ...json, authorization:'Bearer ' + token }, body:'{}' })
  assert.equal(created.status, 200)
  const password = (await created.json()).applicant
  assert.notEqual(password.id, returning, 'no email-based linking')
  const { jar, response } = await google('returning')
  signedIn(response)
  assert.equal((await applicant(jar)).id, returning)
  const state = JSON.parse(readFileSync(saved, 'utf8'))
  writeFileSync(saved, JSON.stringify({ ...state, password:credentials }))
})

test('MG-I on: no global provider logout was ever requested', { skip:stage !== 'on' }, async () => {
  assert.equal((await stats()).logout, 0)
})

test('MG-I switch-off: an existing Google session ends at once while password access continues', { skip:stage !== 'switch-off' }, async () => {
  await marked()
  assert.ok(existsSync(saved), 'run the on stage first')
  const { google:jar, password } = JSON.parse(readFileSync(saved, 'utf8'))
  const token = await applicantToken(jar)
  assert.ok(token, 'the Google session still exists before the merchant returns')
  const page = await onboarding(jar)
  assert.equal(page.status, 303)
  assert.equal(page.location, canonical.origin + '/sign-in?error=unavailable')
  assert.ok(page.setCookies.some(line => { const cookie = parseCookie(line); return cookie.name === 'merqloom_applicant' && cookie.removed }))
  assert.equal(await applicantToken(jar), null, 'the session ended')
  const native = await fetch(backend + '/merchant/applicant', { headers:{ authorization:'Bearer ' + token } })
  assert.equal(native.status, 401, 'the backend refuses the Google identity on its own as well')
  const login = await fetch(backend + '/auth/merchant_applicant/merchant-emailpass', { method:'POST',
    headers:{ 'content-type':'application/json' }, body:JSON.stringify(password) })
  assert.equal(login.status, 200, 'password sign-in continues')
  const response = await fetchRaw(canonical.origin + '/merchant-auth/google')
  assert.equal(response.location, canonical.origin + '/sign-in?error=unavailable')
})
