// B2-Q: structure of the cart-prices browser spec. The copied sign-in functions must match profile-browser.js text exactly; the
// phases, the journey posts and the result contract are checked as text. Offline: nothing runs in a browser here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8')
const spec = read('scripts/cart-prices-browser.js')
const source = read('scripts/profile-browser.js')

// The text of one block of the source: from its first line to the first line that is exactly the closing marker.
function block(text, start, end = '  }') {
  const lines = text.split('\n')
  const first = lines.findIndex(line => line.startsWith(start))
  assert.ok(first >= 0, `source has no line starting with ${start}`)
  const last = lines.findIndex((line, index) => index > first && line === end)
  return lines.slice(first, last + 1).join('\n')
}

test('the wire function is copied verbatim from profile-browser.js', () => {
  assert.ok(spec.includes(block(source, '  const wire = async context => {')), 'wire differs from its source')
})

test('the sign-in helper, its summary and menu locators are copied verbatim from profile-browser.js', () => {
  assert.ok(spec.includes(block(source, '  const signIn = async (surface, email) => {')), 'signIn differs from its source')
  const summary = source.split('\n').find(line => line.startsWith('  const summary = surface =>'))
  const menu = source.split('\n').find(line => line.startsWith('  const menu = surface =>'))
  assert.ok(spec.includes(summary) && spec.includes(menu), 'summary or menu differs from its source')
})

test('the header names the source file and that nothing is verified until the live run', () => {
  assert.ok(spec.includes('profile-browser.js at 6d4a41b'))
  assert.ok(spec.includes('UNVERIFIED UNTIL THE LIVE RUN'))
})

test('the spec has the three phases, and only C is posted in browser-2b', () => {
  for (const phase of ["phase === 'browser-1'", "phase === 'browser-2a'", "phase === 'browser-2b'"]) assert.ok(spec.includes(phase), phase)
  const twoB = spec.slice(spec.indexOf("if (phase === 'browser-2b')"))
  assert.ok(twoB.includes("attempt('C'"))
  assert.equal(twoB.includes("attempt('D'") || twoB.includes("attempt('B'"), false)
  const twoA = spec.slice(spec.indexOf("if (phase === 'browser-2a')"), spec.indexOf("if (phase === 'browser-2b')"))
  assert.ok(twoA.includes("attempt('A'") && twoA.includes("attempt('B'") && twoA.includes("attempt('D'"))
  assert.equal(twoA.includes("attempt('C'"), false)
})

test('the journeys use the selectors and actions from the source: accept-prices, the hidden prices input, the checkout action', () => {
  assert.ok(spec.includes("action: 'accept-prices'"))
  assert.ok(spec.includes('input[name="prices"]'))
  assert.ok(spec.includes("postForm('/store/checkout/action'"))
  assert.ok(spec.includes("'/store/cart/action'"))
})

test('the spec returns one result object with phase, side and findings, and each journey is reported on its own', () => {
  assert.ok(spec.includes('return { phase, side, findings: all, seen: { journeys, before: Boolean(before) } }'))
  assert.equal(spec.split('return {').length - 1, 1, 'one return')
  assert.ok(spec.includes('const attempt = async (name, body) =>'), 'each journey is attempted on its own')
})

import { createRequire } from 'node:module'

test('the spec money text is the storefront money() text for the stack currency: php and usd, on both sides', () => {
  const ts = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('typescript')
  const cartNative = read('apps/storefront/src/app/store/cart-native.ts')
  const body = cartNative.split('\n').find(line => line.includes('new Intl.NumberFormat') && line.includes("currencyDisplay: 'code'"))
  assert.ok(body, 'money() formatter found in cart-native.ts')
  const compiled = ts.transpileModule(`export function money(amount: number, currency = 'php') {\n  ${body.trim()}\n}`,
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  new Function('exports', compiled)(exports)
  const specMoney = spec.split('\n').find(line => line.includes('const money = amount =>'))
  assert.ok(specMoney, 'the spec has its money formatter')
  const body2 = specMoney.trim().replace('const money = amount => ', 'return amount => ').replace(/;$/, '')
  for (const currency of ['php', 'usd']) {
    const specFn = new Function('currency', body2)(currency)
    for (const amount of [0, 10, 12, 1234.5, 0.01]) assert.equal(specFn(amount), exports.money(amount, currency), `${currency} ${amount}`)
  }
})

test('the synthetic buyer in the spec is the one the --profile run uses', () => {
  for (const literal of ["'auth0|profile-p'", "'profile-p@example.test'"]) {
    assert.ok(source.includes(literal), `${literal} in profile-browser.js`)
    assert.ok(spec.includes(literal), `${literal} in the cart-prices spec`)
  }
})

test('check is copied verbatim from profile-browser.js, and signIn uses only helpers the spec defines', () => {
  const checkLine = source.split('\n').find(line => line.startsWith('  const check = (value, message) =>'))
  assert.ok(checkLine, 'profile-browser.js has its check helper')
  assert.ok(spec.includes(checkLine), 'the spec copies check verbatim')
  assert.ok(spec.includes('const findings = []'), 'check has the findings it pushes to')
  for (const helper of ['const wire =', 'const summary =', 'const menu =', 'const signIn =', 'const postForm =', 'const locationOf =', 'const sees =']) assert.ok(spec.includes(helper), helper)
})

test('every post carries the store origin, so the same-origin check accepts it', () => {
  assert.ok(spec.includes('headers: { origin: store }'))
  assert.equal(/context\.request\.post\(store \+ path, \{ form/.test(spec), true)
})

test('the locations are compared as path and query, and every redirect is checked as 303', () => {
  assert.ok(spec.includes('const url = new URL(location, store)'))
  assert.ok(spec.includes('return url.pathname + url.search'))
  assert.ok(spec.includes("response.status() === 303"))
  assert.equal(spec.includes("startsWith('/store/cart?error=prices')\n"), false, 'no bare location comparison remains')
})

test('the add journey is the no-JS form post with the variant, expecting 303 to notice=updated; browser-1 is given the variant', () => {
  const browserOne = spec.slice(spec.indexOf("if (phase === 'browser-1')"), spec.indexOf("if (phase === 'browser-2a')"))
  assert.ok(browserOne.includes("postForm('/store/cart/action', { action: 'add', handle, variant_id: variantId, quantity: '1' })"))
  assert.ok(browserOne.includes("sees(answer, '/store/cart?notice=updated')"))
  assert.equal(browserOne.includes('.click()'), false, 'browser-1 does not click the enhanced quick-add')
  const dxa = readFileSync(new URL('../scripts/dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.ok(dxa.includes("pricesPhase('browser-1', { handle:state.handle, variantId:state.variantId })"))
})

test('the buyer prices are read only in browser-2a, so browser-1 (no buyer) never reads buyer.from', () => {
  const before2a = spec.slice(0, spec.indexOf("if (phase === 'browser-2a')"))
  assert.equal(before2a.includes('buyer.from'), false, 'no buyer read before the 2a branch')
  assert.equal(before2a.includes('money(buyer'), false, 'no money text of the buyer before the 2a branch')
  assert.equal(before2a.includes('fromText'), false, 'no price text before the 2a branch')
  assert.ok(spec.slice(spec.indexOf("if (phase === 'browser-2a')")).includes('const fromText = money(buyer.from)'))
})

test('the checkout answer is the six fields that pass the real checkoutInput and invalidFields', () => {
  const match = /const checkoutAnswer = (\{[^}]*\})/.exec(spec)
  assert.ok(match, 'the spec has its checkout answer')
  const answer = new Function('return ' + match[1])()
  assert.deepEqual(Object.keys(answer).sort(), ['address_1', 'city', 'email', 'first_name', 'last_name', 'postal_code'])
  const ts = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('typescript')
  const validation = ts.transpileModule(read('apps/storefront/src/app/store/checkout/validation.ts'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {}
  new Function('exports', validation)(exports)
  const form = { get: name => answer[name] ?? null }
  const input = exports.checkoutInput(form)
  assert.deepEqual(input, answer, 'checkoutInput reads exactly these fields, unchanged')
  assert.deepEqual(exports.invalidFields(input), [], 'no field is invalid, so B reaches the price gate')
})
