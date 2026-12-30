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
  for (const term of ['edge to edge', 'top gap', '18 : 28', '24 : 36', '44', "'Notifications', 'Facebook', 'Instagram'", "aria-disabled') === 'true'", "getAttribute('href')"]) {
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

// SETTINGS START (Q): the conflict review link goes to the protected cart route, not the generic account page.
test('the conflict review link points at the protected saved-cart route', () => {
  assert.ok(body.includes("getAttribute('href') === '/store/account/saved-cart'"), 'the link is checked against saved-cart')
  assert.ok(!body.includes("getAttribute('href') === '/store/account'"), 'no check against the generic account page')
})
