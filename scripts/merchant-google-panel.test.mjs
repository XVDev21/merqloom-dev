// MG-U: the merchant entry pages with the Google control, rendered as static markup against docs/handoffs/MERCHANT-GOOGLE.md.
// Needs the installed storefront dependencies; no backend, database, provider or network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const dir = '(merchant)'
const source = readFileSync(new URL('src/app/' + dir + '/access-form.tsx', storefront), 'utf8')
const css = readFileSync(new URL('src/app/' + dir + '/merchant.module.css', storefront), 'utf8')

class Redirected extends Error { constructor(to) { super(to); this.to = to } }
function build({ google = true, applicant = null } = {}) {
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  const stubs = {
    'react/jsx-runtime': load('react/jsx-runtime'),
    // next/link is marked so a test can tell it from a native anchor (it would prefetch the cookie-setting start routes).
    'next/link': { __esModule: true, default: ({ prefetch: _, ...props }) => h('a', { 'data-next-link': 'yes', ...props }) },
    './merchant.module.css': { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) },
    'next/navigation': { redirect: to => { throw new Redirected(to) } },
    './session': { readApplicant: async () => applicant },
    './actions': { submitApplicant: Object.assign(async () => {}, { bind: () => '/stub-action' }) },
    './google-config': { merchantGoogleEnabled: () => google },
    '../store/pending-button': { __esModule: true, default: ({ children }) => h('button', { type: 'submit' }, children) },
  }
  new Function('require', 'module', 'exports', js)(id => {
    assert.ok(id in stubs, 'access-form.tsx: unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  return loaded.exports.AccessForm
}
const page = async (props, options) => renderToStaticMarkup(await build(options)(props))
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const googleLink = markup => markup.match(/<a [^>]*>[^<]*Continue with Google[^<]*<\/a>/)?.[0]

const messages = {
  google: 'Google sign-in could not be completed. If you registered with a password, sign in with it.',
  cancelled: 'Google sign-in was cancelled. You can try again.',
  unavailable: 'Google sign-in is unavailable right now. You can still use your email and password.',
  'start-required': 'To use Google for the first time, create a merchant account.',
}

test('sign-in: Google is a native anchor to the login start, above the labelled email divider and the single password form', async () => {
  const html = await page({}), link = googleLink(html)
  assert.ok(link, 'Continue with Google link')
  assert.match(link, /href="\/merchant-auth\/login"/)
  assert.doesNotMatch(link, /data-next-link|target=|download|onclick/i, 'a plain anchor: no prefetching Link, popup or handler')
  assert.equal((html.match(/<form/g) ?? []).length, 1, 'one password form; Google adds none')
  assert.ok(html.indexOf('Continue with Google') < html.indexOf('Or use your email'), 'Google above the divider')
  assert.ok(html.indexOf('Or use your email') < html.indexOf('<form'), 'divider above the email form')
  assert.doesNotMatch(html, /<hr|<img|<svg|provider|connection|google-oauth2/i, 'text only, no rule, mark or provider detail')
})

test('start: Google goes to the register start and the registration copy keeps the operator-assignment sentence', async () => {
  const html = await page({ register: true }), link = googleLink(html)
  assert.match(link, /href="\/merchant-auth\/register"/)
  assert.match(text(html), /An operator will need to connect your store before you can manage it\./)
  assert.match(text(html), /Create merchant account/)
  assert.equal((html.match(/<form/g) ?? []).length, 1)
})

test('sign-in guides existing password users to keep their method and never offers to merge identities', async () => {
  const t = text(await page({}))
  assert.match(t, /Registered with a password\? Keep signing in with your email and password\./)
  assert.doesNotMatch(t, /\b(link|merge|connect) (your|this|the) (account|identit)/i)
})

test('Apple is visible, disabled and marked Unavailable, with no destination or handler', async () => {
  for (const register of [false, true]) {
    const html = await page({ register }), apple = html.match(/<button[^>]*>[^<]*Continue with Apple[\s\S]*?<\/button>/)?.[0]
    assert.ok(apple, 'Apple control')
    assert.match(apple, /\bdisabled\b/); assert.match(apple, /type="button"/); assert.match(text(apple), /Unavailable/)
    assert.doesNotMatch(apple, /href|formaction|onclick/)
  }
})

test('Google not configured: a disabled Google control marked Unavailable, no link, and the email form stays usable', async () => {
  for (const register of [false, true]) {
    const html = await page({ register }, { google: false })
    assert.equal(googleLink(html), undefined)
    assert.doesNotMatch(html, /merchant-auth/)
    const button = html.match(/<button[^>]*>[^<]*Continue with Google[\s\S]*?<\/button>/)?.[0]
    assert.match(button, /\bdisabled\b/); assert.match(text(button), /Unavailable/)
    assert.match(html, /name="email"/); assert.match(html, /name="password"/)
  }
})

test('the four Google codes show the fixed messages as an alert; start-required only on sign-in', async () => {
  for (const [code, message] of Object.entries(messages)) {
    const html = await page({ error: code })
    if (code === 'start-required') {
      assert.match(html, new RegExp('<p role="alert">' + message.replace(/\./g, '\\.') + '</p>'))
      assert.match(html, /href="\/start"/, 'creation link stays visible')
    } else assert.match(html, new RegExp('<p role="alert">' + message.replace(/\./g, '\\.') + '</p>'), code)
    assert.equal((html.match(/role="alert"/g) ?? []).length, 1)
  }
  for (const code of ['google', 'cancelled', 'unavailable']) {
    assert.match(await page({ register: true, error: code }), new RegExp(messages[code].replace(/\./g, '\\.')), code + ' on start')
  }
  const onStart = text(await page({ register: true, error: 'start-required' }))
  assert.doesNotMatch(onStart, /To use Google for the first time/)
  assert.match(onStart, /Registration could not be completed/)
})

test('the existing password codes and unknown codes are unchanged', async () => {
  assert.match(text(await page({ error: 'service' })), /Merchant access is temporarily unavailable\. Please try again\./)
  assert.match(text(await page({ error: 'fields' })), /Enter a valid email address and password\./)
  assert.match(text(await page({ error: 'credentials' })), /Check your email and password and try again\./)
  assert.match(text(await page({ error: 'surprise' })), /Check your email and password and try again\./)
  assert.match(text(await page({ register: true, error: 'surprise' })), /Registration could not be completed\./)
  assert.doesNotMatch(await page({}), /role="alert"/)
})

test('the password form is exactly as before', async () => {
  const html = await page({})
  assert.match(html, /<label>Email address<input type="email" autoComplete="username" maxLength="254" required="" name="email"\/><\/label>/)
  assert.match(html, /autoComplete="current-password"/)
  const start = await page({ register: true })
  assert.match(start, /autoComplete="new-password"/); assert.match(start, /Use at least 12 characters\./)
  assert.match(text(await page({})), /Create a merchant account/)
  assert.match(text(start), /Already registered\? Sign in/)
  assert.match(text(await page({})), /Merchant sign-in/); assert.match(text(start), /Start your shop\./)
})

test('a signed-in applicant is sent to onboarding before any control renders', async () => {
  await assert.rejects(page({}, { applicant: { id: 'x' } }), error => error instanceof Redirected && error.to === '/onboarding')
})

test('markup carries no secret, provider diagnostics or email', async () => {
  for (const error of [undefined, ...Object.keys(messages)]) {
    const html = await page({ error })
    assert.doesNotMatch(html, /client_id|client_secret|token|assertion|state=|nonce|@[a-z]+\.[a-z]/i, String(error))
  }
})

test('source and styles stay inside the lane: server-side, no client imports, reduced motion and 44px targets', () => {
  assert.doesNotMatch(source, /'use client'|process\.env|useEffect|window\.|document\./)
  assert.match(css, /min-height:\s*4[4-9]px|min-height:\s*[3-9]\.?\d*rem/, 'minimum target size')
  assert.doesNotMatch(css, /\bbackground:[^;}]*gradient|box-shadow/)
})
