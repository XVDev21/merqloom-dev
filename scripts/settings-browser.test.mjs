// SETTINGS (Q): structure of the settings browser spec. Offline: read as text and parsed, never run against a stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'settings-browser.js')
const source = readFileSync(file, 'utf8')
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()

test('the settings spec is one async page expression that parses', () => {
  assert.ok(body.startsWith('async page =>'), 'one async page function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'), 'parses as one expression')
  assert.ok(!/\brequire\(|\bimport\s/.test(body), 'no module syntax')
})

test('the settings phase uses only the two unique settings subjects', () => {
  assert.ok(body.includes("'google-oauth2|settings-g'"), 'the Google settings subject')
  assert.ok(body.includes("'auth0|settings-p'"), 'the password settings subject')
  assert.ok(!/crq\|/.test(body), 'no journey identity is reused here')
})

test('the account page shows the settings headings and the sign-out link, and no cart or products', () => {
  assert.ok(body.includes("'Your account'") && body.includes("'Personal details'") && body.includes("'Sign-in method'"), 'the three headings')
  assert.ok(body.includes('/store/account/auth/logout'), 'the sign-out link')
  assert.ok(body.includes("name: 'Cart summary', exact: true }).count() === 0"), 'no cart summary on the account page')
  assert.ok(body.includes("name: 'Your cart', exact: true }).count() === 0"), 'no cart heading on the account page')
  assert.ok(body.includes("locator('ul li[data-handle]').count() === 0"), 'no product cards on the account page')
})

test('the Google link and the password reset link are checked by href, and no password is typed', () => {
  assert.ok(body.includes('https://myaccount.google.com/security'), 'the Google security link')
  assert.ok(body.includes('login?mode=reset') || body.includes('mode=reset'), 'the hosted reset link')
  assert.ok(!/\.fill\(|\.type\(/.test(body), 'no typing, so no password is submitted')
})

test('ordinary account cancellation and expiry are not part of this phase', () => {
  assert.ok(!body.includes('cancel') && !body.includes('expir'), 'left to /store/account coverage elsewhere')
})
