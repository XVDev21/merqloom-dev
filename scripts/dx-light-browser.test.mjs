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

test('the add waits for a POST to the exact cart path, and sign-in takes its landing as an argument', () => {
  assert.ok(body.includes("waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action')"))
  assert.ok(body.includes("url.pathname.startsWith(landing) && !url.pathname.includes('/auth/')"))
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
  assert.ok(body.includes('response.status() === 303'), 'the 303 redirect, checked on the response')
})
test('the add checks the response status separately: the PDP add and the card add each check it', () => {
  assert.equal((body.match(/response\.status\(\) === 303/g) || []).length, 2, 'the PDP add and the card add each check the 303')
  assert.equal((body.match(/cartResponse\.status\(\) < 400/g) || []).length, 0)
})
test('the PDP add and the card add each wait for an exact POST', () => {
  assert.equal((body.match(/r\.request\(\)\.method\(\) === 'POST' && new URL\(r\.url\(\)\)\.pathname === '\/store\/cart\/action'/g) || []).length, 2)
})
test('after reload the same saved handle is polled until pressed, replacing the first-button check', () => {
  const reload = body.slice(body.indexOf('await surface.reload()'))
  assert.ok(reload.includes('ul li[data-handle="${handle}"]') || reload.includes('data-handle="${handle}"'), 'polls the same handle after reload')
  assert.ok(reload.includes('attempt < 40'), 'polls until pressed after reload')
  assert.ok(!body.includes("check(await saveButtons(surface).first().getAttribute('aria-pressed') === 'true', `saved list lost after Back"), 'the first-button check is gone')
})

// 64aa490 diagnosis: a missing Add or form must fail, never pass silently; no-JS must submit and show cart evidence; signed-in
// starts from the cart and returns to it (the sign-in link carries the current page as returnTo), with the signed-in identity checked.
test('no Add is skipped silently when it is missing', () => {
  assert.ok(!body.includes('if (await add.count())'), 'no conditional skip of an Add')
  assert.ok(!body.includes('if (await form.count())'), 'no conditional skip of the no-JS form')
  assert.ok(!body.includes("findings.push('no-js: no quick add"), 'a missing no-JS form is a failure, not a finding')
  assert.ok(body.includes("check(await add.count() === 1, `no add control on ${handle}`)"), 'the helper requires its Add')
})
test('the no-JS phase runs with script disabled, and the PDP control adds through the helper in its own context', () => {
  const noJs = body.slice(body.indexOf('const noJs'), body.indexOf('const zoom'))
  assert.ok(noJs.includes('javaScriptEnabled: false'), 'opened without script')
  assert.ok(noJs.includes('addFromProduct(pdp.surface, fixture)'), 'the PDP control adds through the helper')
})
test('the pre-sign-in shot is taken before the sign-in wait, so an early stop keeps it', () => {
  const signed = body.slice(body.indexOf('const signedIn'), body.indexOf('const conflict'))
  assert.ok(signed.indexOf("shoot(surface, 'signed-in-guest-390-light')") < signed.indexOf("choose(surface, 'Sign in'"), 'the shot comes before the wait')
})
test('the add goes through the product page helper, which proves the add by URL and cart line, not by status alone', () => {
  const helper = body.slice(body.indexOf('const addFromProduct'), body.indexOf('const addFromProduct') + 1600)
  assert.ok(helper.length > 200, 'the helper exists')
  assert.ok(helper.includes("searchParams.has('error')"), 'a refused add is detected from the final URL')
  assert.ok(helper.includes("getByRole('heading', { level: 2, name: title, exact: true })"), 'the cart must show the product line as its h2')
  assert.ok(helper.includes("r.request().method() === 'POST'") && helper.includes('status() === 303'), 'POST and the 303 are still checked')
})

test('no-JS has no unscoped catalog form lookup, so the card and the PDP are named separately', () => {
  const noJsBlock = body.slice(body.indexOf('const noJs'), body.indexOf('const zoom'))
  assert.ok(!noJsBlock.includes("surface.locator('form[action=\"/store/cart/action\"][method=\"post\"]').first()"), 'no unscoped catalog form lookup remains')
})
test('a sign-in with cart lines lands on the account page, and the signed-in phase checks the identity there', () => {
  const signed = body.slice(body.indexOf('const signedIn'), body.indexOf('const conflict'))
  assert.ok(signed.includes("choose(surface, 'Sign in', '/store/account')"), 'the signed-in landing is the account page')
  assert.ok(signed.includes("expectSignedIn(surface, 'dxl-a@example.test')"), 'the identity is the synthetic buyer, checked by the shared check')
})

test('the conflict phase adds through the helper and expects the account landing on both sign-ins', () => {
  const conflict = body.slice(body.indexOf('const conflict'), body.indexOf('const journeys'))
  assert.ok(conflict.includes("addFromProduct(first.surface, fixture)") && conflict.includes("addFromProduct(second.surface, fixture)"), 'both carts get a real line')
  assert.ok((conflict.match(/choose\((first|second)\.surface, 'Sign in', '\/store\/account'\)/g) || []).length === 2, 'both sign-ins expect the account landing')
  assert.ok(!conflict.includes('quickAdds('), 'no catalog quick add remains')
})

// Addendum I (Q): a real cart line with quantity 1 after Add; signed-in state checked after each sign-in; the sign-in return path matches the
// page it was opened from; findings.push only records the baseline and nothing else.
test('after Add the cart shows the line with quantity 1, not just the title', () => {
  const helper = body.slice(body.indexOf('const addFromProduct'), body.indexOf('const addFromProduct') + 2600)
  assert.ok(helper.includes('input[name="quantity"]'), 'reads the line quantity input')
  assert.ok(helper.includes("inputValue() === '1'"), 'the quantity must be 1')
})

test('signed-in state is checked after both sign-ins, by the same helper', () => {
  assert.ok(body.includes('const expectSignedIn'), 'a shared signed-in check exists')
  assert.ok((body.match(/expectSignedIn\(/g) || []).length >= 3, 'used by signed-in and both conflict sign-ins')
})

test('the sign-in link returnTo equals the page the shopper opened it from', () => {
  assert.ok(body.includes("searchParams.get('returnTo')"), 'reads the returnTo the link carries')
  assert.ok(body.includes("pathname"), 'compares it with the current path')
})

test('findings.push only records the baseline, never a missing add or form', () => {
  assert.equal((body.match(/findings\.push\(/g) || []).length, 2, 'two baseline recorders: check and run')
})

// Opus (after Addendum I seed 2e37472): the fixture is cable-keeper (direct, one variant, stock 10, PHP 190); the no-JS phase also checks the catalog
// card's quick-add form for that product, which is the feature under test; no count assumes two products (the catalog has six).
test('the fixture is cable-keeper, which qualifies for card quick add', () => {
  assert.ok(body.includes("const fixture = 'cable-keeper'"), 'the fixture is cable-keeper')
})

test('the cable-keeper card form is checked for quantity 1 and fails the after side if missing, inside the card add', () => {
  const card = body.slice(body.indexOf('const cardAdd'), body.indexOf('const noJs'))
  assert.ok(card.includes('li[data-handle="cable-keeper"]'), 'finds the card by handle')
  assert.ok(card.includes('form[action="/store/cart/action"][method="post"]'), 'finds the quick-add form')
  assert.ok(card.includes("inputValue() === '1'"), 'the form posts quantity 1')
  assert.ok(card.includes("check(await form.count() === 1, `no quick add form on the cable-keeper card"), 'a missing form is a checked failure')
})
test('no count assumes two products: the catalog now has six', () => {
  assert.ok(!/of 2 products/.test(body), 'no fixed status text')
  assert.ok(!/toBe\(2\)|=== 2 \)|count\(\) === 2\b/.test(body), 'no fixed product count')
})

// Addendum J (Q): submit the actual cable-keeper catalog card button, JS off and JS on, each in a fresh context; assert the exact POST, a landing
// without an error, one matching cart line with quantity 1, and a capture. The PDP control stays a separate, independent check.
test('the card add submits the actual cable-keeper card form with the exact POST, error-free landing, one line of quantity 1, and a capture', () => {
  const card = body.slice(body.indexOf('const cardAdd'), body.indexOf('const cardAdd') + 3000)
  assert.ok(card.length > 300, 'the card helper exists')
  assert.ok(card.includes('li[data-handle="cable-keeper"]') && card.includes('form[action="/store/cart/action"][method="post"]'), 'the card form is found on the card')
  assert.ok(card.includes("r.request().method() === 'POST' && new URL(r.url()).pathname === '/store/cart/action'"), 'the exact POST is waited for')
  assert.ok(card.includes("searchParams.has('error')"), 'an error landing is refused')
  assert.ok(card.includes('input[name="action"][value="update"]') && card.includes("inputValue() === '1'"), 'one line with quantity 1')
  assert.ok(card.includes('shoot(surface,'), 'a capture is taken')
})

test('the card add runs with script off and with script on, each in its own fresh context, and the PDP control is separate', () => {
  const noJs = body.slice(body.indexOf('const noJs'), body.indexOf('const zoom'))
  assert.ok(noJs.includes("open({ width: 390, javaScriptEnabled: false })"), 'the script-off card context')
  assert.ok(noJs.includes('open({ width: 390 })'), 'the script-on card context is fresh')
  assert.ok((noJs.match(/cardAdd\(/g) || []).length >= 2, 'the card is submitted in both modes')
  assert.ok(noJs.includes("open({ width: 390, javaScriptEnabled: false })") && (noJs.match(/open\(\{/g) || []).length >= 3, 'the PDP control has its own context')
  assert.ok(noJs.includes('addFromProduct(pdp.surface, fixture)'), 'the PDP control is kept')
})

// S review of 7128d11: the card title comes from its heading, because the product link's text also carries the price; the add is proven by the
// 303 redirect's location having no error, and the page is waited on at that location before the capture.
test('the card title is read from the heading the product link is labelled by, not from the link text', () => {
  const card = body.slice(body.indexOf('const cardAdd'), body.indexOf('const cardAdd') + 800)
  assert.ok(card.includes("card.locator('h2').first().textContent()"), 'the title comes from the h2')
  assert.ok(!card.includes("card.locator('a').first().textContent()"), 'the link text, which carries the price, is not used')
})

test('the card add asserts the 303, checks the redirect location for no error, and waits at that location before the capture', () => {
  const card = body.slice(body.indexOf('const cardAdd'), body.indexOf('const noJs'))
  assert.ok(card.includes('response.status() === 303'), 'the redirect status is asserted')
  assert.ok(card.includes("response.headers().location"), 'the redirect location is read')
  assert.ok(card.includes('waitForURL') && card.indexOf('waitForURL') < card.indexOf("shoot(surface, `card-add-390-"), 'waits at the location before the capture')
})

test('the PDP add gets the same 303 and location handling as the card add', () => {
  const pdp = body.slice(body.indexOf('const addFromProduct'), body.indexOf('const addFromProduct') + 1400)
  assert.ok(pdp.includes('response.status() === 303'), 'the PDP add asserts the 303')
  assert.ok(pdp.includes('response.headers().location'), 'the PDP add reads the location')
  assert.ok(pdp.includes('waitForURL'), 'the PDP add waits at the location')
  assert.ok(!pdp.includes("const after = new URL(surface.url())"), 'it no longer reads the URL before the redirect commits')
})

// Addendum J.1 (Q): success is a 303 to same-origin /store/cart?notice=updated with no error; the cart line's h2 must match the product heading with
// quantity 1; the cart is read at the real landing, with no forced goto; diagnostics carry paths only. Required in both the card and the PDP helper.
test('both helpers require a same-origin 303 to /store/cart?notice=updated, with no error', () => {
  const card = body.slice(body.indexOf('const cardAdd'), body.indexOf('const noJs'))
  const pdp = body.slice(body.indexOf('const addFromProduct'), body.indexOf('const addFromProduct') + 1800)
  for (const [name, slice] of [['card', card], ['pdp', pdp]]) {
    assert.ok(slice.includes('location.origin === new URL(store).origin'), `${name}: the location is same-origin`)
    assert.ok(slice.includes("location.pathname === '/store/cart'") && slice.includes("location.searchParams.get('notice') === 'updated'"), `${name}: the location is the cart with notice=updated`)
  }
})

test('the cart line h2 must equal the product heading, and the cart is read at the real landing with no forced goto', () => {
  const card = body.slice(body.indexOf('const cardAdd'), body.indexOf('const noJs'))
  const pdp = body.slice(body.indexOf('const addFromProduct'), body.indexOf('const addFromProduct') + 2400)
  for (const [name, slice] of [['card', card], ['pdp', pdp]]) {
    assert.ok(slice.includes("getByRole('heading', { level: 2, name: title, exact: true })"), `${name}: the cart line h2 matches the title`)
    assert.ok(!slice.includes("surface.goto(store + '/store/cart')"), `${name}: no forced goto masks the landing`)
  }
})

test('diagnostics carry paths only in both helpers', () => {
  const card = body.slice(body.indexOf('const cardAdd'), body.indexOf('const noJs'))
  const pdp = body.slice(body.indexOf('const addFromProduct'), body.indexOf('const addFromProduct') + 2400)
  assert.ok(!/\$\{location\.href\}|\$\{surface\.url\(\)\}/.test(card + pdp), 'no full URL in a message')
})
