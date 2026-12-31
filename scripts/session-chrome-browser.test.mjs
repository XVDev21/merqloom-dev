// SESSION-UX (Q): structure of the chrome browser spec. Offline: read as text and parsed, never run against a stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'session-chrome-browser.js')
const source = readFileSync(file, 'utf8')
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()

test('the chrome spec is one async page expression that parses', () => {
  assert.ok(body.startsWith('async page =>'), 'one async page function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'), 'parses as one expression')
})

test('the spec returns the DX-LIGHT phase shape and reads the DXL globals', () => {
  assert.ok(body.includes('return { phase, side, findings, seen }'), 'returns phase, side, findings and seen')
  assert.ok(body.includes('const { phase, side, before, store, out } = globalThis.DXL'), 'reads the DXL globals')
  assert.ok(body.includes('if (before) findings.push(message); else throw new Error(message)'), 'check records on before, throws after')
})

test('the public pages are / /start /help /roadmap and /start/merchant', () => {
  assert.ok(body.includes("const publicPages = ['/', '/start', '/help', '/roadmap', '/start/merchant']"), 'the five public pages')
})

test('signed in: the Account menu shows, and a shopper reaches no merchant entry (menu, header, mobile menu, footer)', () => {
  assert.ok(body.includes("name: 'Sign in', exact: true }).count() === 0"), 'no Sign in in the signed-in menu')
  assert.ok(body.includes("name: 'Create account', exact: true }).count() === 0"), 'no Create account in the signed-in menu')
  assert.ok(body.includes("name: 'Become a merchant', exact: true }).count() === 0"), 'no Become a merchant in the signed-in menu')
  assert.ok(body.includes("getByRole('link', { name: /merchant/i }).count() === 0"), 'no merchant link in the signed-in header')
  assert.ok(body.includes("check(!mobile.merchant"), 'no Merchant sign-in in the signed-in mobile menu')
  assert.ok(body.includes("footer') .getByRole('link', { name: 'Start your shop'") || body.includes("locator('footer')") && body.includes("'Start your shop'"), 'no Start your shop in the signed-in footer')
  assert.equal(body.includes("getByText(/Merchant/)"), false, 'the old merchant-visible expectation is gone')
})

test('signed out: no Account menu on the public pages, checked by the account slot', () => {
  assert.ok(body.includes("locator('[data-account-slot]').count() === 0"), 'the signed-out header has no account slot')
})

test('narrow widths: the Merchant link and Your account are read inside the Mobile navigation, after opening the site menu', () => {
  assert.ok(body.includes("const narrow = surface => surface.viewportSize().width <= 896"), 'the 896px breakpoint')
  assert.ok(body.includes("hasText: /^Menu$/"), 'the site menu summary')
  assert.ok(body.includes("locator('nav[aria-label=\"Mobile\"]')"), 'the Mobile navigation landmark')
  assert.ok(body.includes("name: 'Merchant sign-in', exact: true"), 'Merchant sign-in is in the mobile menu')
  assert.ok(body.includes("name: 'Your account', exact: true"), 'Your account is in the mobile menu')
  assert.ok(body.includes("keyboard.press('Escape')") && body.includes("state: 'hidden'"), 'the site menu closes before the account menu opens')
})

test('the signed-out mobile menu offers no Your account', () => {
  assert.ok(body.includes("!mobile.yourAccount"), 'no Your account while signed out')
})

test('the icon-only Account summary at 850px and below stays a 44px target', () => {
  assert.ok(body.includes('surface.viewportSize().width <= 850') && body.includes('box.width >= 44'), 'a 44px target check')
})

test('the open Account panel must sit inside the viewport before the shot', () => {
  assert.ok(body.includes('panelInViewport') && body.includes('box.x + box.width <= width'), 'the bounding box is inside 0..width')
  assert.ok(body.includes('is not inside the viewport'), 'a failed bounding check is reported')
})

test('signed-out redirects: /onboarding to sign-in, and /store/account shows its sign-in prompt and no settings', () => {
  assert.ok(body.includes("goto(store + '/onboarding')") && body.includes("startsWith('/sign-in')"), 'onboarding redirects to sign-in')
  assert.ok(body.includes("'Continue with your account'") && body.includes("name: 'Your account'"), 'the account page prompt and no settings')
})

test('after sign-out the public pages return to the signed-out header', () => {
  assert.ok(body.includes("after sign-out") && body.includes("name: 'Sign out', exact: true }).click()"), 'sign-out is exercised')
})

test('screenshots: the landing menu at every width and theme, and the signed-out landing at 390 and 1280 in light', () => {
  assert.ok(body.includes('[320, 390, 768, 1280, 1440]') && body.includes("['light', 'dark']"), 'the widths and themes')
  assert.ok(body.includes('chrome-landing-${width}-${theme}-after.png'), 'the signed-in landing name')
  assert.ok(body.includes('for (const width of [390, 1280])') && body.includes('chrome-landing-${width}-light-signedout-after.png'), 'the signed-out landing name')
  assert.ok(body.includes('waitForTimeout(400)') && body.includes("fullPage: false"), 'the panel settles and a viewport shot is taken')
})

test('the synthetic subject is used and no password is filled', () => {
  assert.ok(body.includes("'auth0|chrome-p'"), 'the chrome subject')
  assert.ok(!/\.fill\(['"][^'"]*password/i.test(body), 'no password field is filled')
})
