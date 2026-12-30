// PROFILE (Q): structure of the profile browser spec. Offline: read as text and parsed, never run against a stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'profile-browser.js')
const source = readFileSync(file, 'utf8')
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()

test('the profile spec is one async page expression that parses', () => {
  assert.ok(body.startsWith('async page =>'), 'one async page function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'), 'parses as one expression')
})

test('the journeys: save, reload, clear, invalid and unavailable', () => {
  for (const journey of ['saveJourney', 'invalidJourney', 'clearJourney', 'unavailableJourney']) assert.ok(body.includes(journey + ' = async'), `the ${journey} journey`)
  assert.ok(body.includes("surface.goto(store + '/store/account')") && body.includes('reload'), 'save is checked again after a reload')
})

test('the invalid journey keeps only field names in the URL and re-shows the saved values', () => {
  assert.ok(body.includes("=== 'invalid'") && body.includes("searchParams.get('fields')"), 'the URL carries the outcome and field names')
  assert.ok(body.includes("decodeURIComponent(url.search + url.hash)") && body.includes("carried.includes('Ana')"), 'no typed value is in the URL')
  assert.ok(body.includes("noValidate = true"), 'the native pattern is bypassed so the server refusal is what is tested')
})

test('the email is shown read-only and is never an input', () => {
  assert.ok(body.includes("locator('input[name=\"email\"]').count() === 0"), 'no email input')
})

test('the unique profile subject is used, no journey identity is reused', () => {
  assert.ok(body.includes("'auth0|profile-p'"), 'the profile subject')
  assert.ok(!/crq\|/.test(body), 'no crq journey identity')
})

test('the spec never submits a password', () => {
  assert.ok(!/\.fill\(['"][^'"]*password/i.test(body), 'no password field is filled')
})

// Opus, full matrix (red first): the widths and themes, one screenshot per journey, keyboard, overflow and the no-JS pass.
test('the matrix is 320, 390, 768, 1280 and 1440 in light, dark and system', () => {
  assert.ok(body.includes('[320, 390, 768, 1280, 1440]'), 'five widths')
  assert.ok(body.includes("['light', 'dark', 'system']"), 'light, dark and system')
  assert.ok(body.includes('for (const width of widths) for (const theme of themes)'), 'every width and theme runs')
})

test('one after screenshot per journey, named profile-<state>-<width>-<theme>-after.png', () => {
  for (const state of ['saved', 'invalid', 'cleared', 'unavailable']) assert.ok(body.includes(`'${state}'`) && body.includes(`shoot(surface, '${state}'`), `the ${state} screenshot`)
  assert.ok(body.includes("profile-${state}-${width}-${theme}-after.png"), 'the after name pattern')
})

test('invalid marks both phone and postal, and the URL names both fields', () => {
  assert.ok(body.includes("'phone,postal'") || body.includes("fields === 'phone,postal'"), 'the URL names phone and postal')
  assert.ok(body.includes("postal.fill('1x')"), 'postal is refused too')
})

test('keyboard: tab from the start of main through the form in order, each field visibly outlined', () => {
  assert.ok(body.includes("keyboard.press('Tab')"), 'Tab moves focus')
  assert.ok(body.includes("parseFloat(css.outlineWidth) >= 2"), 'a 2px outline')
  assert.ok(body.includes("'First name', 'Last name', 'Mobile number'") && body.includes("'Save details'"), 'the form order ends at Save details')
})

test('no horizontal overflow is checked on every account page', () => {
  assert.ok(body.includes('document.documentElement.scrollWidth > document.documentElement.clientWidth'), 'the overflow check is present')
})

test('the no-JS pass: Company shows the company input, save works and the redirect is shown', () => {
  assert.ok(body.includes('javaScriptEnabled: false'), 'a no-JS context')
  assert.ok(body.includes("getByLabel('Company name')") && body.includes('isVisible()'), 'the company input is visible for Company')
  assert.ok(body.includes("profile=saved") || body.includes("=== 'saved'"), 'the redirect shows saved')
})

// The URL check reads only the query and hash, decoded, so the host or path can never cause a false positive.
test('the invalid URL check reads only the decoded query and hash, never the whole URL', () => {
  assert.ok(!body.includes('url.toString().includes'), 'no whole-URL substring check')
  assert.ok(body.includes('decodeURIComponent(url.search + url.hash)'), 'the decoded query and hash are checked')
  assert.ok(body.includes("'1x'") && !body.includes("postal.fill('12')"), 'the postal probe is unambiguous')
})
