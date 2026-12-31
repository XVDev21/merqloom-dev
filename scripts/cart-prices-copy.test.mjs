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
  assert.ok(spec.includes('return { phase, side, findings, seen: { journeys, before: Boolean(before) } }'))
  assert.equal(spec.split('return {').length - 1, 1, 'one return')
  assert.ok(spec.includes('const attempt = async (name, body) =>'), 'each journey is attempted on its own')
})
