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
  assert.ok(body.includes("main').getByText('Cart summary', { exact: true }).count() === 0"), 'no cart summary in main')
  assert.ok(body.includes("name: 'Your cart', exact: true }).count() === 0"), 'no cart heading on the account page')
  assert.ok(body.includes("locator('main ul li[data-handle]').count() === 0"), 'no product cards in main')
})

test('the Google link and the password reset link are checked by href, and no password is typed', () => {
  assert.ok(body.includes('https://myaccount.google.com/security'), 'the Google security link')
  assert.ok(body.includes('login?mode=reset') || body.includes('mode=reset'), 'the hosted reset link')
  assert.ok(!/\.fill\(|\.type\(/.test(body), 'no typing, so no password is submitted')
})

test('ordinary account cancellation and expiry are not part of this phase', () => {
  assert.ok(!body.includes('cancel') && !body.includes('expir'), 'left to /store/account coverage elsewhere')
})

// Astra relay (settings live run): wait for the signed-in heading before the menu; exclude a cart summary in main by text; 390 and 1280 in light and dark;
// sign-out; cart continuity on /store/cart for the same buyer.
test('sign-in waits for the Your account heading before it opens the menu', () => {
  const sign = body.slice(body.indexOf('const signIn'), body.indexOf('const accountPage'))
  assert.ok(sign.indexOf("getByRole('heading', { name: 'Your account'") > -1, 'the heading is waited on')
  assert.ok(sign.indexOf("getByRole('heading', { name: 'Your account'") < sign.indexOf('summary(surface).click()', sign.indexOf('Your account')), 'the heading comes before the menu is opened')
})

test('a cart summary is excluded from main by text, not from the whole page', () => {
  assert.ok(body.includes("locator('main').getByText('Cart summary', { exact: true })"), 'the cart summary is searched in main')
})

test('the widths are 390 and 1280, in light and dark themes', () => {
  assert.ok(body.includes('[390, 1280]'), 'widths 390 and 1280')
  assert.ok(body.includes("['light', 'dark']"), 'light and dark')
  assert.ok(body.includes("addInitScript") && body.includes('merqloom-appearance'), 'the theme is set before load')
})

test('sign-out ends the signed-in state and the menu offers Sign in again', () => {
  assert.ok(body.includes("a[href=\"/store/account/auth/logout\"]") && body.includes('.click()'), 'the sign-out link is clicked')
  assert.ok(body.includes("name: 'Sign in', exact: true") && body.includes('after sign-out the menu does not offer Sign in'), 'after sign-out the menu offers Sign in')
})

test('cart continuity: the cart route stays the cart for the same buyer and is not redirected to the account page', () => {
  assert.ok(body.includes("goto(store + '/store/cart')") && body.includes("where(surface) === '/store/cart'"), 'the cart route is checked after sign-in')
})

test('sign-out clicks the link inside main and proves the signed-out state with a fresh account GET', () => {
  assert.ok(body.includes("surface.locator('main a[href=\"/store/account/auth/logout\"]')"), 'the logout click is scoped to main')
  assert.ok(body.includes("surface.goto(store + '/store/account')"), 'a fresh account GET follows the sign-out')
  assert.ok(body.includes("getByText(/^Signed in as /)"), 'the fresh GET checks for no signed-in identity')
})

test('main excludes both Cart summary and Your cart summary', () => {
  assert.ok(body.includes("getByText('Your cart summary', { exact: true }).count() === 0"), 'Your cart summary is excluded from main')
})

test('the issuer logout leg is answered and the storefront logout is not mocked', () => {
  assert.ok(body.includes("url.pathname === '/store/account/auth/logout'") && body.includes("post_logout_redirect_uri"), 'only the issuer leg is answered')
  assert.ok(!body.includes("route.fulfill({ status: 200"), 'the storefront logout response is not faked')
})
