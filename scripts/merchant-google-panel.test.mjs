// MG-U v1.2 (Amendments 1 and 2): the single merchant entry page and its in-place mode switch, rendered as static markup against
// docs/handoffs/MERCHANT-GOOGLE.md. The click behaviour itself (no navigation) is proven in a real browser by merchant-google-browser.js.
// Needs the installed storefront dependencies; no backend, database, provider or network.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const read = path => readFileSync(new URL('src/app/' + path, storefront), 'utf8')
const source = read('(merchant)/access-form.tsx')
const entrySource = existsSync(new URL('src/app/(merchant)/entry-switch.tsx', storefront)) ? read('(merchant)/entry-switch.tsx') : ''
const css = read('(merchant)/merchant.module.css')

class Redirected extends Error { constructor(to, permanent = false) { super(to); this.to = to; this.permanent = permanent } }
function compile(path, stubs) {
  const js = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', js)(id => {
    assert.ok(id in stubs, path + ': unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  return loaded.exports
}
const returnPath = () => compile('(merchant)/sign-in/return-path.ts', {})
const navigation = { redirect: to => { throw new Redirected(to) }, permanentRedirect: to => { throw new Redirected(to, true) } }
const common = { 'react/jsx-runtime': load('react/jsx-runtime'), 'next/navigation': navigation }
const styleStub = { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
const pendingStub = { __esModule: true, default: ({ children }) => h('button', { type: 'submit' }, children) }
const entry = () => compile('(merchant)/entry-switch.tsx', { 'react/jsx-runtime': load('react/jsx-runtime'), react: React,
  '../store/pending-button': pendingStub, './merchant.module.css': styleStub })
function accessForm({ google = true, applicant = null } = {}) {
  return compile('(merchant)/access-form.tsx', { ...common, './entry-switch': entry(),
    // next/link is marked so a test can tell it from a native anchor.
    'next/link': { __esModule: true, default: ({ prefetch: _, ...props }) => h('a', { 'data-next-link': 'yes', ...props }) },
    './session': { readApplicant: async () => applicant },
    './actions': { submitApplicant: Object.assign(async () => {}, { bind: (_, register) => register ? '/stub-create' : '/stub-signin' }) },
    './google-config': { merchantGoogleEnabled: () => google },
    './merchant.module.css': styleStub,
    '../store/pending-button': pendingStub,
  }).AccessForm
}
const page = async (props, options) => renderToStaticMarkup(await accessForm(options)(props))
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
// What a sighted or screen-reader user gets: the stacked spans that are not the active mode are aria-hidden.
const visible = markup => text(markup.replace(/<span [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, ''))
const alerts = markup => [...markup.matchAll(/<p role="alert">([^<]*)<\/p>/g)].map(match => match[1])
const create = { register: true }

const messages = {
  google: 'Google sign-in could not be completed. If you registered with a password, sign in with it.',
  cancelled: 'Google sign-in was cancelled. You can try again.',
  unavailable: 'Google sign-in is unavailable right now. You can still use your email and password.',
}

test('sign-in is the default mode: heading, switch, one Google anchor, divider, one form', async () => {
  const html = await page({})
  assert.match(visible(html), /Merchant sign-in/); assert.doesNotMatch(visible(html), /Start your shop/)
  assert.match(visible(html), /Sign in to check your shop setup\./)
  assert.match(html, /<a href="\/sign-in" aria-current="page">Sign in<\/a>/)
  assert.match(html, /<a href="\/sign-in\?mode=create">Create account<\/a>/)
  assert.doesNotMatch(html, /aria-current="page">Create account/)
  assert.equal((html.match(/<form/g) ?? []).length, 1, 'one password form; Google and the switch add none')
  assert.match(html, /<button type="submit">Sign in<\/button>/)
  assert.match(html, /autoComplete="current-password"/)
  assert.match(visible(html), /Registered with a password\? Keep signing in with your email and password\./)
})

test('create mode: the switch marks Create account, the operator explanation stays (as the bottom note), the form keeps its create validation', async () => {
  const html = await page(create), t = visible(html)
  assert.match(t, /Start your shop\./); assert.doesNotMatch(t, /Merchant sign-in/)
  assert.match(t, /Create an account to start assisted shop setup\./)
  assert.match(html, /<a href="\/sign-in\?mode=create" aria-current="page">Create account<\/a>/)
  assert.match(html, /<a href="\/sign-in">Sign in<\/a>/)
  assert.match(t, /An operator connects your store before you can manage it\./)
  assert.match(html, /<button type="submit">Create merchant account<\/button>/)
  assert.match(html, /autoComplete="new-password"/); assert.match(t, /Use at least 12 characters\./)
  assert.doesNotMatch(t, /Registered with a password\?/)
})

test('Google: one plain anchor to /merchant-auth/google in both modes, above the divider, with an aria-hidden brand mark', async () => {
  for (const props of [{}, create]) {
    const html = await page(props), link = html.match(/<a [^>]*href="\/merchant-auth\/google"[^>]*>[\s\S]*?<\/a>/)?.[0]
    assert.ok(link, 'Continue with Google link')
    assert.equal((html.match(/merchant-auth/g) ?? []).length, 1, 'exactly one Google destination')
    assert.doesNotMatch(link, /data-next-link|target=|download|onclick/i, 'a plain anchor: no prefetching Link, popup or handler')
    assert.match(link, /<svg[^>]*aria-hidden="true"[^>]*focusable="false"/)
    for (const colour of ['#4285F4', '#EA4335', '#FBBC05', '#34A853']) assert.ok(link.includes(colour), colour)
    assert.equal(text(link).trim(), 'Continue with Google', 'the mark adds no text to the name')
    assert.ok(html.indexOf('merchant-auth/start') < html.indexOf('Or use your email'), 'Google above the divider')
    assert.ok(html.indexOf('Or use your email') < html.indexOf('<form'), 'divider above the email form')
    assert.doesNotMatch(html, /<hr|<img|provider|connection|google-oauth2/i)
  }
})

test('no /start destination, alternate bottom link or old Google start route is left in the page', async () => {
  for (const props of [{}, create]) {
    const html = await page(props)
    assert.doesNotMatch(html, /href="\/start"|merchant-auth\/(login|register)|Already registered|>Create a merchant account<\/a>/)
  }
})

test('Apple is visible, disabled and marked Unavailable, with no destination or handler, in both modes', async () => {
  for (const props of [{}, create]) {
    const html = await page(props), apple = html.match(/<button[^>]*>[^<]*Continue with Apple[\s\S]*?<\/button>/)?.[0]
    assert.ok(apple)
    assert.match(apple, /\bdisabled\b/); assert.match(apple, /type="button"/); assert.match(text(apple), /Unavailable/)
    assert.doesNotMatch(apple, /href|formaction|onclick/)
  }
})

test('Google not configured: a disabled Google control marked Unavailable in both modes and email stays usable', async () => {
  for (const props of [{}, create]) {
    const html = await page(props, { google: false })
    assert.doesNotMatch(html, /merchant-auth/)
    const button = html.match(/<button[^>]*>[\s\S]*?Continue with Google[\s\S]*?<\/button>/)?.[0]
    assert.match(button, /\bdisabled\b/); assert.match(text(button), /Unavailable/)
    assert.match(button, /aria-hidden="true"/, 'the mark stays decorative')
    assert.match(html, /name="email"/); assert.match(html, /name="password"/)
  }
})

test('the three Google codes show one fixed alert in either mode; start-required is withdrawn and is only the default message', async () => {
  for (const props of [{}, create]) {
    for (const [code, message] of Object.entries(messages)) assert.deepEqual(alerts(await page({ ...props, error: code })), [message], code)
  }
  assert.deepEqual(alerts(await page({ error: 'start-required' })), ['Check your email and password and try again.'])
  assert.deepEqual(alerts(await page({ ...create, error: 'start-required' })), ['Registration could not be completed. If you already have an account, sign in to resume setup.'])
})

test('the existing password codes and unknown codes are unchanged', async () => {
  assert.deepEqual(alerts(await page({ error: 'service' })), ['Merchant access is temporarily unavailable. Please try again.'])
  assert.deepEqual(alerts(await page({ error: 'fields' })), ['Enter a valid email address and password.'])
  assert.deepEqual(alerts(await page({ error: 'credentials' })), ['Check your email and password and try again.'])
  assert.deepEqual(alerts(await page({ ...create, error: 'surprise' })), ['Registration could not be completed. If you already have an account, sign in to resume setup.'])
  assert.deepEqual(alerts(await page({})), [])
})

test('the password form is exactly as before', async () => {
  const html = await page({})
  assert.match(html, /<label>Email address<input type="email" autoComplete="username" maxLength="254" required="" name="email"\/><\/label>/)
  assert.match(html, /<label>Password<input type="password" autoComplete="current-password" minLength="1" maxLength="128" required="" name="password"\/><\/label>/)
})

test('a signed-in applicant is sent to onboarding before any control renders', async () => {
  await assert.rejects(page({}, { applicant: { id: 'x' } }), error => error instanceof Redirected && error.to === '/onboarding')
})

test('markup carries no secret, provider diagnostics or email', async () => {
  for (const error of [undefined, ...Object.keys(messages)]) {
    for (const props of [{}, create]) assert.doesNotMatch(await page({ ...props, error }), /client_id|client_secret|token|assertion|state=|nonce|@[a-z]+\.[a-z]/i)
  }
})

test('/sign-in passes only the exact mode create; anything else is sign-in', async () => {
  const entryPage = compile('(merchant)/sign-in/page.tsx', { ...common, './return-path': returnPath(), '../access-form': { AccessForm: () => null } }).default
  const props = async query => (await entryPage({ searchParams: Promise.resolve(query) })).props
  for (const [query, create] of [[{ mode: 'create' }, true], [{}, false], [{ mode: 'CREATE' }, false], [{ mode: ['create', 'x'] }, false], [{ mode: 'x', error: 'google' }, false]]) {
    assert.equal((await props(query)).register, create, JSON.stringify(query))
  }
  assert.equal((await props({ mode: 'create', error: 'fields' })).error, 'fields')
})

test('/start is gone: no page, no redirect, no folder (the route answers 404)', () => {
  assert.equal(existsSync(new URL('src/app/(merchant)/start/page.tsx', storefront)), false)
  assert.equal(existsSync(new URL('src/app/(merchant)/start', storefront)), false)
})

test('the tab title follows the mode', async () => {
  const entryPage = compile('(merchant)/sign-in/page.tsx', { ...common, './return-path': returnPath(), '../access-form': { AccessForm: () => null } })
  const title = async query => (await entryPage.generateMetadata({ searchParams: Promise.resolve(query) })).title
  assert.equal(await title({}), 'Merchant sign-in | Merqloom')
  assert.equal(await title({ mode: 'create' }), 'Create merchant account | Merqloom')
  assert.equal(await title({ mode: 'x' }), 'Merchant sign-in | Merqloom')
})

test('password errors return to the page in the mode the user submitted from; success opens onboarding', async () => {
  const stubs = { ...common, 'next/cache': { revalidatePath: () => {} }, './onboarding/presentation/view': {}, './sign-in/return-path': returnPath(), './session': { enterApplicant: async (email) => {
    if (email === 'down@c2.example.test') throw new Error('service'); return email === 'ok@c2.example.test' } } }
  const { submitApplicant } = compile('(merchant)/actions.ts', stubs)
  const form = (email, password) => { const data = new FormData(); data.set('email', email); data.set('password', password); return data }
  const outcome = async (register, data) => { try { await submitApplicant(register, data) } catch (error) { return error.to } }
  assert.equal(await outcome(false, form('nope', 'x')), '/sign-in?error=fields')
  assert.equal(await outcome(true, form('nope', 'x')), '/sign-in?mode=create&error=fields')
  assert.equal(await outcome(true, form('a@c2.example.test', 'short')), '/sign-in?mode=create&error=fields')
  assert.equal(await outcome(false, form('a@c2.example.test', 'x')), '/sign-in?error=credentials')
  assert.equal(await outcome(true, form('a@c2.example.test', 'long-enough-password')), '/sign-in?mode=create&error=credentials')
  assert.equal(await outcome(true, form('down@c2.example.test', 'long-enough-password')), '/sign-in?mode=create&error=service')
  assert.equal(await outcome(false, form('down@c2.example.test', 'x')), '/sign-in?error=service')
  assert.equal(await outcome(true, form('ok@c2.example.test', 'long-enough-password')), '/onboarding')
})

test('no internal link still points to /start', () => {
  for (const path of ['page.tsx', 'help/chapters.ts', '(merchant)/actions.ts', '(merchant)/access-form.tsx', '(merchant)/entry-switch.tsx']) {
    assert.doesNotMatch(read(path), /["'`]\/start["'`?]/, path)
  }
})

test('styles: motion is optional, short, transform and opacity only; targets, tokens and contrast stay', () => {
  const motion = css.match(/@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/g) ?? []
  const outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g, '')
  assert.ok(motion.length >= 1, 'motion lives in a no-preference block')
  assert.doesNotMatch(outside.replace(/\.panel button[^{]*\{[^}]*\}/g, ''), /@keyframes|animation\s*:/, 'no animation outside the no-preference block')
  const times = [...motion.join('').matchAll(/(\d+(?:\.\d+)?)(ms|s)\b/g)].map(m => m[2] === 's' ? m[1] * 1000 : +m[1])
  assert.ok(times.length > 0 && times.every(ms => ms <= 250), 'durations at most 250ms: ' + times)
  for (const frame of motion.join('').matchAll(/@keyframes[^{]*\{([\s\S]*?\})\s*\}/g)) assert.doesNotMatch(frame[1].replace(/\b(transform|opacity)\s*:[^;}]*/g, ''), /\b(width|height|margin|padding|top|left|background|color)\s*:/)
  assert.doesNotMatch(css, /\bbackground:[^;}]*gradient|box-shadow|#[0-9a-f]{3,8}\b/i, 'tokens only: no gradient, shadow or raw colour')
  assert.match(css, /min-height:\s*4[4-9]px/)
})

test('styles: every entry track can shrink and long words wrap, so 320px at 200% text reflows', () => {
  assert.match(css, /\.modes \{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/)
  assert.match(css, /\.social \{[^}]*grid-template-columns:minmax\(0,1fr\)/)
  assert.match(css, /\.social a, \.merchant \.social button \{[^}]*flex-wrap:wrap[^}]*min-width:0/)
  assert.match(css, /\.entry form \{[^}]*grid-template-columns:minmax\(0,1fr\)/)
  assert.match(css, /\.entry input \{[^}]*width:100%[^}]*min-width:0/)
  assert.match(css, /\.entry h1 \{[^}]*overflow-wrap:anywhere/)
})

test('styles: the heading fits a phone line and sits clear of the switch; the divider is a labelled text row, not an hr', () => {
  assert.match(css, /\.entry h1 \{[^}]*text-wrap:balance/)
  assert.match(css, /\.entry h1 \{[^}]*font-size:clamp\(/)
  assert.match(css, /\.entry h1 \{[^}]*margin-bottom:(1\.[5-9]\d*|[2-9])/)
  assert.match(css, /\.divider \{[^}]*max-width:none[^}]*display:flex/, 'a paragraph max-width must not shorten the rules')
  assert.match(css, /\.divider::before, \.divider::after \{[^}]*content:""[^}]*border-top:1px solid var\(--edge-line\)/)
})

test('the server file stays server-side and credential-free', () => {
  assert.doesNotMatch(source, /'use client'|process\.env|useEffect|window\.|document\./)
  assert.doesNotMatch(entrySource, /process\.env|fetch\(|localStorage|sessionStorage/)
})

test('both mode-dependent form actions are passed from the server and the form uses the active one', async () => {
  const html = await page({}), created = await page(create)
  assert.match(html, /<form action="\/stub-signin"/); assert.match(created, /<form action="\/stub-create"/)
  assert.match(source, /submitApplicant\.bind\(null, ?false\)/); assert.match(source, /submitApplicant\.bind\(null, ?true\)/)
  assert.match(entrySource, /action=\{register ?\? ?create ?: ?signIn\}/)
})

test('the switch changes mode in place: no router, no navigation call, History API and title only', () => {
  assert.match(entrySource, /^'use client'/)
  assert.match(entrySource, /window\.history\.replaceState\(null, ?'', ?entryUrl\(/)
  assert.match(entrySource, /document\.title ?= ?entryTitle\(/)
  assert.doesNotMatch(entrySource, /useRouter|router\.|next\/navigation|next\/link|usePathname|useSearchParams|pushState|location\.(href|assign|replace|reload)|window\.location/)
  assert.match(entrySource, /event\.preventDefault\(\)/)
})

test('only a plain primary click is intercepted; the URL and title follow the mode', () => {
  const { plainPrimaryClick, entryUrl, entryTitle } = entry()
  const click = extra => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, defaultPrevented: false, ...extra })
  assert.equal(plainPrimaryClick(click()), true)
  for (const extra of [{ button: 1 }, { button: 2 }, { metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { defaultPrevented: true }]) {
    assert.equal(plainPrimaryClick(click(extra)), false, JSON.stringify(extra))
  }
  assert.equal(entryUrl('create'), '/sign-in?mode=create'); assert.equal(entryUrl('sign-in'), '/sign-in')
  assert.equal(entryTitle('create'), 'Create merchant account | Merqloom'); assert.equal(entryTitle('sign-in'), 'Merchant sign-in | Merqloom')
})

test('markup: both modes are stacked in one cell, only the active one is exposed, the indicator is decorative and the mode is on the root', async () => {
  for (const [props, mode, hidden] of [[{}, 'sign-in', 'Start your shop.'], [create, 'create', 'Merchant sign-in']]) {
    const html = await page(props)
    assert.match(html, new RegExp(`<div class="entry" data-mode="${mode}"`))
    assert.match(html, /<span class="indicator" aria-hidden="true"><\/span>/)
    assert.equal((html.match(/<h1/g) ?? []).length, 1)
    assert.ok(html.includes(`aria-hidden="true">${hidden}</span>`), 'the other mode is aria-hidden')
    assert.equal((html.match(/data-for="sign-in"/g) ?? []).length, (html.match(/data-for="create"/g) ?? []).length, 'every stacked slot has both modes')
  }
})

test('one shared note slot sits after the form, so nothing above the submit button depends on the mode', async () => {
  for (const [props, shown, hidden] of [[{}, /Registered with a password\? Keep signing in/, /An operator connects/], [create, /An operator connects your store before you can manage it\./, /Registered with a password/]]) {
    const html = await page(props), after = html.slice(html.indexOf('</form>'))
    assert.equal((html.match(/class="methodNote swap"/g) ?? []).length, 1, 'one note slot')
    assert.match(visible(after), shown); assert.doesNotMatch(visible(after), hidden)
    assert.doesNotMatch(visible(html.slice(0, html.indexOf('</form>'))), /Registered with a password|An operator connects/, 'no mode-dependent note above the button')
  }
  assert.doesNotMatch(text(source + entrySource), /operator will need to connect/)
})

test('the two descriptions are one short sentence each, so their slot is about one line in both modes', async () => {
  for (const [props, sentence] of [[{}, 'Sign in to check your shop setup.'], [create, 'Create an account to start assisted shop setup.']]) {
    const description = (await page(props)).match(/<p class="swap">([\s\S]*?)<\/p>/)[1]
    assert.ok(visible(description).trim() === sentence && sentence.length <= 50, sentence)
  }
})

test('the password guidance slot always exists so the button never jumps; it is described only in create mode', async () => {
  const html = await page({}), created = await page(create)
  assert.match(html, /<small id="password-guidance"/); assert.match(created, /<small id="password-guidance"/)
  assert.doesNotMatch(html, /aria-describedby/); assert.match(created, /aria-describedby="password-guidance"/)
  assert.doesNotMatch(visible(html), /Use at least 12 characters/); assert.match(visible(created), /Use at least 12 characters\./)
})

test('styles: the switch indicator slides by transform, mode text crossfades by opacity and transform, nothing resizes', () => {
  assert.match(css, /\.indicator \{[^}]*position:absolute/)
  assert.match(css, /\[data-mode=create\] \.indicator \{[^}]*transform:translateX\(/)
  assert.match(css, /\.swap \{[^}]*display:grid/); assert.match(css, /\.swap > \* \{[^}]*grid-area:1 ?\/ ?1/)
  assert.match(css, /\.swap > \[aria-hidden=true\] \{[^}]*opacity:0[^}]*visibility:hidden/)
  const motion = (css.match(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g) ?? []).join('')
  assert.match(motion, /\.indicator \{[^}]*transition:transform/)
  assert.match(motion, /\.swap > \* \{[^}]*transition:[^;}]*opacity[^;}]*transform/)
  assert.doesNotMatch(motion, /transition:[^;}]*\b(width|height|margin|padding|top|left|all)\b/, 'transitions never touch layout')
  assert.doesNotMatch(css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g, ''), /transition\s*:/, 'reduced motion: swaps are instant')
})
