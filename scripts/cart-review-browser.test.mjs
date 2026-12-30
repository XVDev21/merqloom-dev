// CR1 lane q: structure of the cart review browser spec. Offline: the spec is read as text and parsed, never run against a stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cart-review-browser.js')
const source = readFileSync(file, 'utf8')
// The runner's rule: comment lines are dropped, and what remains is one "async page => { ... }" expression with nothing after it.
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()

test('the spec is one async page expression with nothing after it', () => {
  assert.ok(body.startsWith('async page =>') || body.startsWith('async (page) =>') || body.startsWith('async page => {'), 'one async page function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'), 'parses as one expression')
  assert.ok(!/\brequire\(|\bimport\s|'use strict'/.test(body), 'no module syntax')
})

test('the five phases are continuity, review-edit, guest-auth, conflict and matrix, in that order', () => {
  const phases = ['continuity', 'review-edit', 'guest-auth', 'conflict', 'matrix']
  let at = -1
  for (const phase of phases) {
    const next = body.indexOf(`phase === '${phase}'`, at + 1)
    assert.ok(next > at, `phase ${phase} is present after the previous one`)
    at = next
  }
})

test('two-line continuity compares unchanged lines and the subtotal at update, review, edit, Back, reload and another tab', () => {
  const continuity = body.slice(body.indexOf('const continuity'), body.indexOf('const reviewEdit'))
  for (const point of ['update', 'review', 'edit', 'back', 'reload', 'another tab']) {
    assert.ok(continuity.toLowerCase().includes(point), `the continuity check covers ${point}`)
  }
  assert.ok(continuity.includes('subtotal'), 'the subtotal is compared')
  assert.ok(continuity.includes('snapshot'), 'lines are compared as a snapshot')
  assert.ok(continuity.includes('context.newPage()'), 'another tab is a second page in the same context')
})

test('the Review cart and Edit cart controls are named and their paths are checked', () => {
  assert.ok(body.includes("name: 'Review cart'"), 'Review cart is found by name')
  assert.ok(body.includes("name: 'Edit cart'"), 'Edit cart is found by name')
  assert.ok(body.includes("'/store/cart/review'"), 'the review path is checked')
})

test('guest-auth hides the signed-in Review cart for a guest, and the sign-in return is checked by sign-in itself', () => {
  const guest = body.slice(body.indexOf('const guestAuth'), body.indexOf('const conflict'))
  assert.ok(guest.includes("name: 'Review cart'") && guest.includes('count() === 0'), 'a guest does not see Review cart')
  assert.ok(body.includes("check(returnTo === new URL(surface.url()).pathname"), 'the sign-in return path is checked in signIn')
})
test('conflict uses an independent identity for each journey, never a reused buyer', () => {
  const conflict = body.slice(body.indexOf('const conflict'), body.indexOf('const matrix'))
  assert.ok(conflict.includes("identity = 'e'"), 'the conflict buyer e is its own, built in this phase')
  assert.ok(!/identity = '[acd]'/.test(conflict), 'no buyer from another journey is reused')
  assert.ok(!conflict.includes('Continue to checkout') && !conflict.includes('Place order'), 'no checkout is started')
})

test('the matrix covers 320, 390, 768, 1280 and 1440 widths in light, dark and system themes, before and after', () => {
  const matrix = body.slice(body.indexOf('const matrix'))
  assert.ok(body.includes('const widths = [320, 390, 768, 1280, 1440]'), 'the five widths')
  assert.ok(body.includes("const themes = ['light', 'dark', 'system']"), 'the three themes')
  assert.ok(matrix.includes('for (const width of widths)') && matrix.includes('for (const theme of themes)'), 'the matrix loops over both')
  assert.ok(matrix.includes('side') && matrix.includes('motif'), 'captures are labelled by side and motifs')
})

test('nothing in the spec submits payment, places an order, or types into a form', () => {
  assert.equal((body.match(/\.fill\(/g) || []).length, 1, 'the only fill is the quantity of one line')
  assert.ok(!/\.type\(|Place order|Pay now|checkout\/action/.test(body), 'no payment or typing')
})

// U's store margin drawings (commit 1e98f31): [data-store-motifs] is hidden below 1440 px and in forced colours; shown at 1440.
// The header and main boxes are recorded per width and theme, so a before and after run can be compared without a shift.
test('the matrix checks the store motifs: hidden below 1440 px, shown at 1440, with header and main boxes recorded', () => {
  const matrix = body.slice(body.indexOf('const matrix'), body.indexOf('const shoot'))
  assert.ok(matrix.includes('[data-store-motifs]'), 'the motif selector is checked')
  assert.ok(matrix.includes("getComputedStyle(el).display") && matrix.includes("'absent'"), 'the computed display, or its absence, is read')
  assert.ok(matrix.includes('width >= 1440'), 'shown at 1440 and above, hidden below')
  assert.ok(matrix.includes("seen[`header-") && matrix.includes("getBoundingClientRect"), 'the header and main boxes are recorded')
})

// Blockers from Astra's CR1 relay, against Opus's markup (feat/cart-review-s): the cart shows a quantity input and a line total; the review shows
// "Quantity N" text and the same total. Lines are compared as normalized fields, never by innerText, because the controls differ between pages.
test('lines are compared as normalized fields: title, variant, quantity and total, never innerText', () => {
  const continuity = body.slice(body.indexOf('const continuity'), body.indexOf('const reviewEdit'))
  assert.ok(!continuity.includes('innerText()'), 'no innerText comparison in the continuity journey')
  assert.ok(body.includes('const lineData'), 'a normalized line reader exists')
  assert.ok(body.includes("'input[name=\"quantity\"]'") && body.includes('Quantity'), 'the quantity is read from the cart input or the review text')
  assert.ok(body.includes("'Item subtotal'"), 'the subtotal is read from the Item subtotal value on each page')
})

test('the update is the exact Update POST with a 303 to the cart with notice=updated, and the new quantity is read after it lands', () => {
  const continuity = body.slice(body.indexOf('const continuity'), body.indexOf('const reviewEdit'))
  assert.ok(continuity.includes("r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action'"), 'the exact POST is waited for')
  assert.ok(continuity.includes('response.status() === 303'), 'the 303 is checked')
  assert.ok(continuity.includes("notice') === 'updated'"), 'the cart landed with notice=updated')
  assert.ok(continuity.includes("'Cart updated.'") || continuity.includes('Cart updated.'), 'the Cart updated status is read')
  assert.ok(continuity.includes("inputValue() === '2'") || continuity.includes("'2'"), 'the new quantity is read after the landing')
})

// Astra's relay on the CR1 spec: exact landing URLs, a visible signed-in state, review-edit on the cart before sign-in, and guest-auth that signs in
// with cart lines, lands on the account page, and then checks the saved cart on /store/cart.
test('sign-in asserts the exact landing pathname, not a prefix', () => {
  const sign = body.slice(body.indexOf('const signIn'), body.indexOf('const expectSignedIn'))
  assert.ok(sign.includes('url.pathname === landing'), 'the landing is matched exactly')
  assert.ok(!sign.includes('startsWith(landing)'), 'no prefix match')
})

test('the signed-in state is a visible check, not a hidden count', () => {
  const expect = body.slice(body.indexOf('const expectSignedIn'), body.indexOf('// Adds one product card'))
  assert.ok(expect.includes('isVisible()'), 'the Signed in as text is visible')
})

test('review-edit goes to the cart before it signs in, so sign-in never runs on about:blank', () => {
  const review = body.slice(body.indexOf('const reviewEdit'), body.indexOf('const guestAuth'))
  assert.ok(review.indexOf("goto(store + '/store/cart')") > -1 && review.indexOf("goto(store + '/store/cart')") < review.indexOf('signIn('), 'the cart is opened before the sign-in')
})

test('guest-auth signs in with cart lines, lands on the account page, then checks the saved cart on /store/cart', () => {
  const guest = body.slice(body.indexOf('const guestAuth'), body.indexOf('const conflict'))
  assert.ok(guest.includes("signIn(surface, '/store/account/saved-cart')"), 'the sign-in with lines lands on the protected saved-cart route')
  assert.ok(guest.indexOf("signIn(surface, '/store/account/saved-cart')") < guest.lastIndexOf("goto(store + '/store/cart')"), 'the saved cart is checked after the landing')
  assert.ok(guest.includes("hasText:title") && guest.includes("hasText:'Qty 1'"), 'account retains the adopted line and quantity' )
})

test('continuity leaves blank, conflict adopts before comparing and protected lines stay on Account', () => {
  assert.match(body, /identity = 'c'\s+await surface.goto/)
  assert.match(body, /addCard\(first.surface, 'cable-keeper'\)[\s\S]*signIn\(first.surface, '\/store\/account\/saved-cart'\)/)
  assert.match(body, /Saved to your account/)
})

test('both conflict contexts enter the clean cart URL before testing the exact return path', () => {
  for (const context of ['first','second']) {
    const start = body.indexOf('await addCard(' + context + '.surface,')
    const end = body.indexOf('await signIn(' + context + '.surface,', start)
    assert.ok(start >= 0 && end > start && body.slice(start, end).includes(context + ".surface.goto(store + '/store/cart')"))
  }
})

// SETTINGS START (Q): the protected cart lives at /store/account/saved-cart. Sign-ins that adopt, conflict or refuse a cart land there, and the
// generic /store/account carries identity and security only, never a cart.
test('cart-carrying sign-ins land on the protected saved-cart route, not the generic account page', () => {
  assert.ok(!body.includes("signIn(surface, '/store/account')"), 'no sign-in lands on the generic account')
  assert.ok(!body.includes("signIn(first.surface, '/store/account')") && !body.includes("signIn(second.surface, '/store/account')"), 'the conflict sign-ins do not land on the generic account')
  assert.ok((body.match(/'\/store\/account\/saved-cart'/g) || []).length >= 3, 'the three cart-carrying sign-ins use the protected route')
})
