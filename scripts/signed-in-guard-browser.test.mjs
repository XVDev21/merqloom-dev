// SIGNED-IN-GUARD (Q): structure of the guard browser spec. Offline: read as text and parsed, never run against a stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'signed-in-guard-browser.js')
const source = readFileSync(file, 'utf8')
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()

test('the guard spec is one async page expression that parses', () => {
  assert.ok(body.startsWith('async page =>'), 'one async page function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'), 'parses as one expression')
})

test('the spec returns the guard phase shape the runner expects', () => {
  assert.ok(body.includes('return { phase, side, findings, seen }'), 'returns phase, side, findings and seen')
  assert.ok(body.includes('const { phase, side, before, store, out } = globalThis.DXL'), 'reads the DXL globals')
})

test('a failing check throws on the candidate and is only recorded on main', () => {
  assert.ok(body.includes('if (before) findings.push(message); else throw new Error(message)'), 'check records on before, throws after')
})

test('the three sign-in routes are checked for landing on the account page and no hosted hit', () => {
  assert.ok(body.includes("for (const query of ['', '?mode=signup', '?provider=google'])"), 'login, signup and google routes')
  assert.ok(body.includes('context.issuerHits === hits'), 'the hosted form is not reached while signed in')
  assert.ok(body.includes('onAccount'), 'the landing is the account page')
})

test('reset still reaches the synthetic issuer', () => {
  assert.ok(body.includes("'/store/account/auth/login?mode=reset'"), 'the reset route is visited')
  assert.ok(body.includes('context.issuerHits > hits'), 'the reset route reaches the issuer')
})

test('the menu checks no Sign in or Create account and shots the open menu at 390 and 1280, light and dark', () => {
  assert.ok(body.includes("getByRole('link', { name: 'Sign out', exact: true }).waitFor({ state: 'visible'"), 'waits for the open panel before the shot')
  assert.ok(body.includes('waitForTimeout(400)'), 'waits for the panel transition to finish')
  assert.ok(body.includes('surface.screenshot({ path: `${out}/guard-menu-${width}-${theme}-after.png`, fullPage: false })'), 'a viewport shot, not the element')
  assert.ok(!body.includes('menu(surface).screenshot('), 'the element crop is no longer used')
  assert.ok(body.includes("name: 'Sign in', exact: true }).count() === 0"), 'no Sign in link in the signed-in menu')
  assert.ok(body.includes("name: 'Create account', exact: true }).count() === 0"), 'no Create account link')
  assert.ok(body.includes('for (const width of [390, 1280]) for (const theme of [\'light\', \'dark\'])'), 'the 390 and 1280 light and dark matrix')
  assert.ok(body.includes('guard-menu-${width}-${theme}-after.png'), 'the menu screenshot name')
})

test('evil returnTo values go to the account page and never request evil.test', () => {
  assert.ok(body.includes("'https://evil.test', '//evil.test'"), 'both evil forms')
  assert.ok(body.includes('context.evilHits === hits'), 'no request to evil.test')
  assert.ok(body.includes("url.hostname === 'evil.test'"), 'evil.test is intercepted and counted')
})

test('after sign-out login works again', () => {
  assert.ok(body.includes('logoutJourney'), 'the sign-out journey exists')
  assert.ok(body.includes('login after sign-out did not reach the hosted form'), 'login reaches the form again')
  assert.ok(body.includes("'Signed in as guard-p@example.test'"), 'the shopper is signed in again')
})

test('the subject is the synthetic guard identity and no password is filled', () => {
  assert.ok(body.includes("'auth0|guard-p'"), 'the guard subject')
  assert.ok(!/\.fill\(['"][^'"]*password/i.test(body), 'no password field is filled')
})
