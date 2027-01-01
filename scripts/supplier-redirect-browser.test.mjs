// SUPPLIER (Q): structure of the supplier-redirect browser spec. Offline: read as text, never run against a stack.
//   node --test scripts/supplier-redirect-browser.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const dir = path.dirname(fileURLToPath(import.meta.url))
const source = readFileSync(path.join(dir, 'supplier-redirect-browser.js'), 'utf8')
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()
const read = name => readFileSync(path.join(dir, name), 'utf8')

test('the supplier spec parses as one function expression', () => {
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'))
})

test('the spec is opt-in: it runs only as phase supplier and the existing phases do not reference it', () => {
  assert.ok(body.includes("check(phase === 'supplier'"), 'the spec refuses any other phase')
  for (const name of ['session-toast-browser.js', 'profile-browser.js', 'session-chrome-browser.js']) {
    assert.equal(read(name).includes('supplier-redirect'), false, `${name} references the supplier spec`)
  }
})

test('the guards fail closed: a local store, a supplier buyer and a product page are required', () => {
  assert.ok(body.includes("/^http:\\/\\/(127\\.0\\.0\\.1|localhost)"), 'a local disposable store is required')
  assert.ok(body.includes('no synthetic supplier buyer is provided'), 'the buyer is required')
  assert.ok(body.includes('no supplier product page is provided'), 'the product page is required')
})

test('the result contract: one function returning { phase, side, findings, seen }', () => {
  assert.ok(body.includes('return { phase, side, findings, seen }'), 'the result shape')
  assert.ok(/before\) findings\.push/.test(body) && /else \{[\s\S]*throw error/.test(body), 'before records, after throws, with a screenshot first')
})

test('the buyer cookie name, path and httpOnly match the storefront code', () => {
  const session = read('../apps/storefront/src/app/store/buyer-session.ts')
  assert.ok(session.includes("const name = 'merqloom_buyer'") && session.includes("path:'/store'") && session.includes('httpOnly:true'), 'storefront cookie facts')
  assert.ok(body.includes("cookie.name === 'merqloom_buyer' && cookie.path === '/store' && cookie.httpOnly"), 'the spec checks the same cookie facts')
})

test('the supplier home and the sign-in form match the storefront code', () => {
  const active = read('../apps/storefront/src/app/active-session.ts')
  assert.ok(active.includes("supplier:'/store/cart'"), 'the supplier home is /store/cart')
  assert.ok(body.includes("at(surface) === '/store/cart'"), 'the spec expects /store/cart')
  const page = read('../apps/storefront/src/app/store/account/sign-in/page.tsx')
  assert.ok(page.includes('name="email"') && page.includes('name="password"'), 'the form fields are email and password')
  assert.ok(body.includes("getByRole('button', { name: 'Sign in', exact: true })"), 'the spec clicks the real Sign in button')
})

test('the supplier env names the disposable stack needs exist in the code that reads them', () => {
  const config = read('../apps/storefront/src/app/store/supplier-config.ts')
  for (const name of ['MERQLOOM_SUPPLIER_BUYER_PROOF', 'MERQLOOM_MQ203A_DISPOSABLE', 'MERQLOOM_SUPPLIER_BUYER_KEY', 'MEDUSA_PUBLISHABLE_KEY']) {
    assert.ok(config.includes(name), `${name} is read by supplier-config.ts`)
  }
  assert.ok(config.includes('127\\.0\\.0\\.1:19001'), 'the backend URL is pinned to 127.0.0.1:19001')
  const routing = read('../apps/backend/src/modules/proof-profile.ts')
  assert.ok(routing.includes("MERQLOOM_SUPPLIER_ROUTING_PROOF !== 'true'"), 'the routing flag is read by the backend profile')
})

test('no literal secret or key is written in the spec, and it does not log', () => {
  assert.equal(/pk_[A-Za-z0-9]{8,}/.test(body), false, 'no literal publishable key')
  assert.equal(body.includes('console.log'), false, 'the spec does not log')
})

test('the gaps are recorded, not claimed', () => {
  assert.ok(body.includes('supplier sign-out: not in this phase (gap, not run)'), 'sign-out is a recorded gap')
  assert.ok(body.includes('both signed in: not reachable'), 'both-signed-in is a recorded gap')
})

test('the hosted issuer is routed and aborted, each request counted, so a sign-in there is reported and never a certificate crash', () => {
  assert.match(body, /await context\.route\('https:\/\/buyer\.example\.test\/\*\*', route => \{ context\.issuerHits \+= 1; return route\.abort\(\) \}\)/)
  assert.ok(!body.includes("context.on('request'"), 'the counting listener is gone, so no request is counted twice')
})

test('the shopper-login journey waits for the supplier cart like S3, checks the precondition, then reports the login result', () => {
  const s4 = body.slice(body.indexOf('shopper login from a supplier session goes to /store/cart'), body.indexOf('seen.notExercised'))
  const addAt = s4.indexOf("getByRole('button', { name: /^Add .*to cart/i })")
  const waitAt = s4.indexOf("[data-cart-announcer][role=status]")
  const preAt = s4.indexOf('precondition: the supplier entry after a supplier add')
  const loginAt = s4.indexOf("goto(store + '/store/account/auth/login'")
  assert.ok(addAt > -1 && waitAt > addAt, 'the announcer wait comes after the add click')
  assert.ok(preAt > waitAt && loginAt > preAt, 'the precondition is checked before the shopper login is tried')
  assert.match(s4, /\.goto\(store \+ '\/store\/account\/auth\/login', \{ waitUntil: 'load' \}\)\.catch\(\(\) => \{\}\)/)
  assert.ok(s4.indexOf('issuerHits === hitsBefore') < s4.indexOf('a shopper login from a supplier session went to'), 'the hosted-sign-in check reads first')
})
