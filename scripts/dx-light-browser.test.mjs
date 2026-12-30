// DX-LIGHT Addendum G: structure of the disposable browser spec. Offline: the spec is read as text and parsed, never run against a stack.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'dx-light-browser.js')
const source = readFileSync(file, 'utf8')
// The runner's rule: comment lines are dropped, and what remains is one "async page => { ... }" expression with nothing after it.
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()
const PHASES = ['guest', 'favorites', 'keyboard', 'no-js', 'zoom', 'desktop', 'signed-in', 'conflict']

test('the spec is one async page expression with nothing after it', () => {
  assert.match(body, /^async\s+page\s*=>\s*\{/)
  assert.ok(body.endsWith('}'), 'nothing follows the function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'))
})

test('the spec has no require, no strict mode and no module code', () => {
  assert.ok(!/\brequire\(/.test(body) && !/'use strict'|"use strict"/.test(body) && !/\bimport\s/.test(body))
})

test('the eight phases are declared in the runner order', () => {
  const declared = /const journeys = \{([^}]*)\}/.exec(body)?.[1] ?? ''
  const names = declared.split(',').map(entry => entry.trim().split(':')[0].trim().replace(/^'|'$/g, '')).filter(Boolean)
  assert.deepEqual(names, PHASES)
})

test('the header checks measure edges, hero gap, 44 px targets and inert placeholders', () => {
  for (const term of ['edge to edge', 'top gap', 'clamp(1.75rem, 2.5vw, 2rem)', '1.25rem', '44', 'Featured desk tray', 'header > div:first-child', 'data-action-icon="${name}"', 'coming soon', "ul li[data-handle]:not([hidden])", 'present(']) {
    assert.ok(body.includes(term), `missing ${term}`)
  }
})

test('the conflict journey separates the conflict view from the denied view and asserts the review link', () => {
  assert.ok(body.includes('Your account already has an open cart'))
  assert.ok(body.includes("'This account view is not available'"), 'denied view is named')
  assert.ok(body.includes("'Review cart issue'"))
})

test('a check asserts only on the candidate and only records on the baseline', () => {
  assert.ok(/if \(before\) findings\.push\(message\); else throw new Error\(message\)/.test(body))
})

test('the spec never types, fills or submits a form directly', () => {
  assert.ok(!/\.fill\(|\.type\(|\.pressSequentially\(|requestSubmit|\.submit\(/.test(body))
})

test('no direct backend call is made from the spec', () => {
  // route.fetch is Playwright's GET of the store's own sign-in redirect; a bare fetch() or an API path would be a direct call.
  assert.ok(!/(?<![.\w])fetch\(|XMLHttpRequest|\/api\//.test(body))
})

// Regression for the favourites strict-mode failure: two status nodes exist, the filter's status must be found by its place, and the count exact.
test('no status locator is a bare p[role=status]: it would match the product count too', () => {
  assert.ok(!/locator\('p\[role="status"\]'\)/.test(body))
})

test('the filter status is the first status after the Saved button, with the exact saved count', () => {
  assert.ok(body.includes('xpath=following-sibling::p[@role="status"][1]'))
  assert.ok(body.includes('`Showing ${saved} of ${total} products on this page.`'))
  assert.ok(body.includes('aria-pressed="true"'), 'the saved count comes from pressed Save buttons')
})

// A model of the tree, not the browser: the product count, the filter button and its status, and the grid. It shows the lookup finds
// the filter's status when both statuses are present, and that the expected text is the one the spec builds.
test('model: with both statuses present, the status after the Saved button is the filter status', () => {
  const tree = { children: [
    { tag: 'p', role: 'status', text: '2 products' },
    { tag: 'button', name: 'Saved on this page' },
    { tag: 'p', role: 'status', text: 'Showing 1 of 2 products on this page.' },
    { tag: 'ul', children: [{ tag: 'li', handle: 'desk-tray' }, { tag: 'li', handle: 'felt-desk-mat' }] },
  ] }
  const following = (parent, index) => parent.children.slice(index + 1).find(node => node.tag === 'p' && node.role === 'status')
  const button = tree.children.findIndex(node => node.name === 'Saved on this page')
  assert.equal(following(tree, button).text, 'Showing 1 of 2 products on this page.')
  const saved = 1, total = 2
  assert.equal(following(tree, button).text, `Showing ${saved} of ${total} products on this page.`)
})

// Navigation regression for the Back rerun: each navigation is waited for by its destination, and diagnostics carry paths only.
test('the product click waits for the exact PDP path before Back, and Back waits for the catalog path', () => {
  assert.ok(body.includes('waitForURL(url => url.pathname === pdp'), 'waits for the exact PDP')
  assert.ok(body.includes("waitForURL(url => url.pathname === '/store'"), 'waits for the catalog on return')
  assert.ok(!/goBack\(\);\s*\n\s*if \(!await present/.test(body), 'no check runs straight after a bare goBack')
})

test('add to cart waits for the cart action response, and sign-in waits for the account page', () => {
  assert.ok(body.includes("waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action')"))
  assert.ok(body.includes("url.pathname.startsWith('/store/account') && !url.pathname.includes('/auth/')"))
})

test('diagnostics carry the sanitized path only, never a query or a hash', () => {
  assert.ok(body.includes('new URL(surface.url()).pathname'))
  assert.ok(body.includes('at ${where(surface)}'))
})

// Astra's assignment: switching the filter off before leaving the page invalidates the reset assertion. The Back step must not click it.
test('the Back step asserts the filter is on before the product click and does not click it again', () => {
  const back = body.slice(body.indexOf("favorites: Back after a product link"), body.indexOf("favorites: Back after a product link") + 1200)
  assert.ok(back.includes("aria-pressed') === 'true'"), 'asserts on before the product click')
  assert.ok(!/getByRole\('button', \{ name: 'Saved on this page', exact: true \}\)\.click\(\)/.test(back), 'does not click the filter in the Back step')
  assert.ok(back.includes("ul li[data-handle]:not([hidden]) a"), 'the click targets a visible card')
})

// Correction per Astra's recorded release of 023b60e: exact PDP with a visible h1, hydrated same-handle check, filter off after Back and reload,
// exact cart POST pathname, and response status checked separately.
test('the Back step waits for the exact PDP with a visible h1 before going back', () => {
  const back = body.slice(body.indexOf('favorites: Back after a product link'))
  assert.ok(back.includes("getByRole('heading', { level: 1 })"), 'waits for the PDP heading')
  assert.ok(back.includes('.waitFor({ state: \'visible\'') || back.includes("state: 'visible'"), 'the h1 must be visible')
})

test('after Back the saved product is polled by handle for pressed after hydration', () => {
  const back = body.slice(body.indexOf('favorites: Back after a product link'))
  assert.ok(back.includes('data-handle="${handle}"') || back.includes('data-handle=${handle}') || back.includes("[data-handle=\"${"), 'selects the same product by handle')
  assert.ok(back.includes('attempt < 40') && back.includes('aria-pressed") === \'true\'') || back.includes("aria-pressed') === 'true'"), 'polls until pressed')
})

test('the filter is checked off after Back and again after reload', () => {
  const back = body.slice(body.indexOf('favorites: Back after a product link'))
  assert.ok(back.includes('reload('), 'reloads the catalog')
  const offChecks = back.match(/aria-pressed'\) === 'false'/g) || []
  assert.ok(offChecks.length >= 2, 'filter-off checked after Back and after reload')
})

test('the cart action is matched by its exact pathname, and its status is checked separately from the wait', () => {
  assert.ok(body.includes("new URL(r.url()).pathname === '/store/cart/action'"), 'exact pathname, not a substring')
  assert.ok(!body.includes("r.url().includes('/store/cart/action')"), 'no substring match left')
  assert.ok(body.includes("cartResponse.status() < 400"), 'status below 400, checked on the response')
})

test('every cart add checks the response status separately', () => {
  assert.equal((body.match(/cartResponse\.status\(\) < 400/g) || []).length, 3)
})

// Addendum H: each cart wait matches method POST and the exact path; the same saved handle is polled after Back and after reload.
test('every cart wait matches request method POST and the exact path, then asserts status', () => {
  assert.equal((body.match(/r\.request\(\)\.method\(\) === 'POST' && new URL\(r\.url\(\)\)\.pathname === '\/store\/cart\/action'/g) || []).length, 3)
  assert.equal((body.match(/cartResponse\.status\(\) < 400/g) || []).length, 3)
})

test('after reload the same saved handle is polled until pressed, replacing the first-button check', () => {
  const reload = body.slice(body.indexOf('await surface.reload()'))
  assert.ok(reload.includes('ul li[data-handle="${handle}"]') || reload.includes('data-handle="${handle}"'), 'polls the same handle after reload')
  assert.ok(reload.includes('attempt < 40'), 'polls until pressed after reload')
  assert.ok(!body.includes("check(await saveButtons(surface).first().getAttribute('aria-pressed') === 'true', `saved list lost after Back"), 'the first-button check is gone')
})
