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
  assert.ok(body.includes("decodeURIComponent(url.search + url.hash)") && body.includes("carried.includes('Synthetic')"), 'no typed value is in the URL')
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

// ACCOUNT-1 (Q): navigation, sign-out and re-entry, two distinct shoppers, disabled and temporary-failure states, cart separation.
test('navigation: in-page links to Personal details, Delivery address, Security and Orders reach their sections', () => {
  assert.ok(body.includes('navigationJourney = async'), 'the navigationJourney journey')
  for (const name of ['Personal details', 'Delivery address', 'Security', 'Orders']) assert.ok(body.includes(`'${name}'`), `the ${name} link`)
  assert.ok(body.includes("getByRole('navigation', { name: 'Account sections' })"), 'links are in the Account sections navigation (U dbd0b29)')
  for (const id of ['personal-details', 'delivery-address', 'security', 'orders']) assert.ok(body.includes(`'${id}'`), `the #${id} target`)
  assert.ok(body.includes('getBoundingClientRect') && body.includes('innerHeight'), 'the target section is brought into the viewport')
})

test('U dbd0b29: the outcome has focus after save; a refused save focuses the first refused field; the read failure and disabled states match', () => {
  assert.ok(body.includes('activeElement') && body.includes("'Your details are saved.'"), 'the saved outcome has focus')
  assert.ok(body.includes("labels?.[0]?.innerText") && body.includes("'Mobile number'"), 'the first refused field (phone) has focus')
  assert.ok(body.includes("We couldn't load your saved details. Nothing was changed."), 'the read-failure alert text')
  assert.ok(body.includes("getElementById('delivery-address')"), 'no delivery address section on a failed read')
  assert.ok(body.includes("'Try again'") && body.includes("count() === 0"), 'disabled has no retry link')
  assert.ok(body.includes("'nav[aria-label=\"Account sections\"]'") || body.includes("closest('nav[aria-label=\"Account sections\"]')"), 'nav links are skipped in the form order')
})

test('sign-out and re-entry: the saved details are still there after signing out and back in', () => {
  assert.ok(body.includes('signOutJourney = async'), 'the signOutJourney journey')
  assert.ok(body.includes("'Sign out'") && body.includes('/store/account/auth/logout'), 'sign-out goes through the logout route')
  assert.ok(body.includes("inputValue() === 'Synthetic'"), 're-entry shows the saved first name again')
})

test('two distinct shoppers: the second shopper never sees the first shopper details', () => {
  assert.ok(body.includes('twoShoppersJourney = async'), 'the twoShoppersJourney journey')
  assert.ok(body.includes("'auth0|profile-q'") && body.includes('profile-q@example.test'), 'a second synthetic subject')
  assert.ok(body.includes("inputValue() !== 'Synthetic'"), 'no first-shopper value is shown')
})

test('disabled is separate from temporary failure: disabled has no form, temporary failure offers a GET retry', () => {
  assert.ok(body.includes('disabledJourney = async'), 'the disabledJourney journey')
  assert.ok(body.includes("Saving your details isn't available on this store yet.") && body.includes("getByRole('button', { name: 'Save details'"), 'disabled shows the off notice and no save button')
  assert.ok(body.includes('readFailureJourney = async') && body.includes("'Try again'") && body.includes("getAttribute('href')") && body.includes("'/store/account'"), 'temporary failure links back with a GET to /store/account')
  assert.ok(body.includes('DXL.readFailure') || body.includes('readFailure) await run'), 'the read-failure pass runs only when the runner sets readFailure')
  assert.ok(body.includes("profileOff"), 'the disabled variant comes from the runner flag, not from a guessed route')
})

test('cart separation: the account page never shows cart or product money', () => {
  assert.ok(body.includes('cartJourney = async'), 'the cartJourney journey')
  assert.ok(body.includes('Subtotal|Add to cart|') && body.includes('\\$\\d'), 'the account page is checked for cart and product money')
})

test('every new journey runs in the matrix or the one-off pass, and the before side records without asserting', () => {
  assert.ok(body.includes('await run(`navigation'), 'navigation is run through the same run wrapper')
  assert.ok(body.includes('if (!before) throw error'), 'a failing journey throws only on the after side')
})

// ACCOUNT-1 Addendum B2: the disabled phase runs only the disabled journey; the enabled matrix and the no-JS pass are skipped.
test('the disabled phase skips the enabled matrix and the no-JS pass', () => {
  assert.ok(body.includes('if (!globalThis.DXL.profileOff) {'), 'the matrix and the no-JS pass sit behind the profileOff gate')
  assert.ok(body.indexOf('if (!globalThis.DXL.profileOff) {') < body.indexOf('for (const width of widths)'), 'the gate opens before the matrix')
  assert.ok(body.indexOf('if (globalThis.DXL.profileOff) {') > body.indexOf('javaScriptEnabled: false'), 'the disabled variant comes after the gated no-JS pass')
})

test('A1R access: the signed-in half is in the enabled block with the subject and email set before sign-in; the disabled phase asserts only the guest', () => {
  const enabled = body.indexOf('if (!globalThis.DXL.profileOff) {')
  const access = body.indexOf("'access: a guest has no details form, a signed-in shopper has one (390 light)'")
  const disabledGuest = body.indexOf("'disabled access: a guest has no details form (390 light)'")
  assert.ok(enabled >= 0 && access > enabled, 'the signed-in access check is inside the enabled block')
  assert.ok(disabledGuest > body.indexOf('if (globalThis.DXL.profileOff) {'), 'the disabled phase keeps a guest-only check')
  assert.ok(body.includes("shopper.context.subject = 'auth0|profile-p'") && body.includes("shopper.context.email = 'profile-p@example.test'"), 'the shopper context carries subject and email before signIn')
  const subjectAt = body.indexOf("shopper.context.subject = 'auth0|profile-p'")
  const signAt = body.indexOf('await signIn(shopper.surface', subjectAt)
  assert.ok(subjectAt > 0 && signAt > subjectAt, 'the subject is set before signIn')
  const disabledBlock = body.slice(body.indexOf('if (globalThis.DXL.profileOff) {'), body.indexOf("await run('disabled 390 light'"))
  assert.equal(disabledBlock.includes('signIn('), false, 'the disabled phase does not sign in')
})
