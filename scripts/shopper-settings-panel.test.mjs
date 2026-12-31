// SETTINGS and PROFILE · the signed-in shopper's account panel: details, sign-in and security; never a cart. Compiles the real component; no server or browser.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const account = new URL('src/app/store/account/', storefront)
const source = file => readFileSync(new URL(file, account), 'utf8')
const compile = (path, modules) => {
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id === 'react/jsx-runtime') return load(id)
    if (id in modules) return modules[id]
    if (id === 'next/link') return { __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) }
    assert.fail('unexpected import ' + id)
  }, loaded, loaded.exports)
  return loaded.exports
}
const styles = { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
const button = { __esModule:true, default:({ children, icon }) => h('button', null, icon, children) }
function loadPanel() {
  const icon = compile(new URL('../../components/action-icon.tsx', account), { './action-icon.module.css':styles })
  const panel = compile(new URL('settings-panel.tsx', account), { '../../components/action-icon':icon, './settings-panel.module.css':styles, '../pending-button':button })
  return panel
}
// PendingButton is stood in for by a plain button.
function render(profile, details, failed) { return renderToStaticMarkup(h(loadPanel().default, { profile, details, failed })) }
const words = markup => markup.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const links = markup => [...markup.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(found => [found[1], words(found[2])])
// Links that leave the section they are in; the in-page section links are checked on their own.
const away = markup => links(markup).filter(link => !link[0].startsWith('#'))
const base = { name:'Sample Shopper', email:'shopper@example.test', emailVerified:true, provider:'password', orders:false }
const LOGOUT = ['/store/account/auth/logout', 'Sign out']

const saved = { firstName:'Sample', lastName:'Shopper', phone:'+639171234567', work:'company', company:'Sample Co',
  address:{ line1:'1 Sample Street', line2:'', city:'Sample City', province:'Cebu', postal:'6000' } }
const empty = { firstName:'', lastName:'', phone:'', work:'none', company:'', address:null }
const tag = (markup, name) => new RegExp('<input[^>]*name="' + name + '"[^>]*>', 'g')
const input = (markup, name) => [...markup.matchAll(tag(markup, name))].map(found => found[0])
const FIELDS = ['firstName', 'lastName', 'phone', 'company', 'line1', 'line2', 'city', 'province', 'postal']
const NOT_HERE = "Saving your details isn't available on this store yet."

test('one Your account heading; email is shown, never editable', () => {
  const markup = render(base, { profile:saved })
  assert.equal(markup.match(/<h1/g).length, 1)
  assert.match(markup, /<h1>Your account<\/h1>/)
  assert.match(words(markup), /Email shopper@example\.test Verified/)
  assert.doesNotMatch(markup, /name="email"/)
  assert.match(words(render({ ...base, emailVerified:false }, { profile:empty })), /shopper@example\.test Not verified/)
  assert.doesNotMatch(words(render({ ...base, emailVerified:undefined }, { profile:empty })), /[Vv]erified/)
})

test('the form posts to the save route with every field labelled and filled from the saved record', () => {
  const markup = render(base, { profile:saved })
  assert.match(markup, /<form[^>]*action="\/store\/account\/profile\/action"[^>]*method="post"|<form[^>]*method="post"[^>]*action="\/store\/account\/profile\/action"/)
  for (const name of FIELDS) {
    const [field] = input(markup, name)
    const id = /\sid="([^"]+)"/.exec(field)[1]
    assert.ok(markup.includes('<label for="' + id + '">'), name)
  }
  for (const [name, value] of [['firstName', 'Sample'], ['phone', '+639171234567'], ['company', 'Sample Co'], ['line1', '1 Sample Street'], ['postal', '6000']]) {
    assert.ok(input(markup, name)[0].includes('value="' + value + '"'), name)
  }
  assert.match(input(markup, 'phone')[0], /inputMode="tel"/i)
  assert.match(input(markup, 'postal')[0], /inputMode="numeric"/i)
  assert.match(words(markup), /Save details/)
  assert.doesNotMatch(markup, /required/, 'every field can be cleared')
})

test('the browser check accepts every phone form the server accepts, and refuses the rest', () => {
  const pattern = /pattern="([^"]+)"/.exec(input(render(base, { profile:empty }), 'phone')[0])[1].replace(/&#x27;/g, "'")
  const check = new RegExp('^(?:' + pattern + ')$', 'v')
  for (const ok of ['09171234567', '+639171234567', '0917 123 4567', '+63 (917) 123-4567']) assert.ok(check.test(ok), ok)
  for (const bad of ['9171234567', '0817 123 4567', '0917123456', '091712345678', 'phone']) assert.ok(!check.test(bad), bad)
})

test('work is a fieldset of three choices, and the company box is shown by CSS alone', () => {
  const markup = render(base, { profile:saved })
  const radios = input(markup, 'work')
  assert.deepEqual(radios.map(radio => /value="([^"]+)"/.exec(radio)[1]), ['company', 'self-employed', 'none'])
  assert.match(radios[0], /checked=""/)
  assert.match(words(markup), /Company Self-employed Prefer not to say/)
  assert.match(input(render(base, { profile:empty }), 'work')[2], /checked=""/)
  const sheet = source('settings-panel.module.css')
  assert.match(sheet, /\.company\s*\{[^}]*display:\s*none/)
  assert.match(sheet, /\.work:has\(input\[value=['"]?company['"]?\]:checked\)\s+\.company\s*\{[^}]*display:/)
})

test('field errors are linked to their inputs, and the company box stays open for its error', () => {
  const markup = render(base, { profile:empty, status:'invalid', fields:['phone', 'company'] })
  for (const name of ['phone', 'company']) {
    const [field] = input(markup, name)
    assert.match(field, /aria-invalid="true"/, name)
    const id = /aria-describedby="([^" ]+)/.exec(field)[1]
    assert.match(markup, new RegExp('<p[^>]*id="' + id + '"[^>]*>[^<]+</p>'), name)
  }
  assert.match(input(markup, 'work')[0], /checked=""/)
  assert.doesNotMatch(input(markup, 'firstName')[0], /aria-invalid/)
  assert.match(markup, /role="alert"[^>]*>[^<]*nothing was changed/i)
})

test('a refusal that names no field does not point at marked fields', () => {
  const markup = render(base, { profile:saved, status:'invalid', fields:[] })
  assert.doesNotMatch(words(markup), /marked/)
  assert.match(words(markup), /couldn't accept those details\. Nothing was changed/)
  assert.doesNotMatch(markup, /aria-invalid/)
})

test('a saved notice is a status; a failed save says nothing changed', () => {
  assert.match(render(base, { profile:saved, status:'saved' }), /role="status"[^>]*>Your details are saved\./)
  assert.match(words(render(base, { profile:saved, status:'unavailable' })), /couldn't save your details\. Nothing was changed/)
  assert.doesNotMatch(render(base, { profile:saved }), /role="(status|alert)"/)
})

test('when saving is unavailable there is no form and no pretend button, only what the sign-in shares', () => {
  for (const details of [undefined, { profile:null }, { profile:null, status:'saved' }]) {
    const markup = render(base, details)
    assert.ok(words(markup).includes(NOT_HERE))
    assert.match(words(markup), /Name Sample Shopper Email shopper@example\.test/)
    assert.doesNotMatch(markup, /<form|<input|<button|Your details are saved/)
  }
})

test('the query names only known states and fields', () => {
  const { profileQuery } = loadPanel()
  assert.deepEqual(profileQuery('saved'), { status:'saved', fields:[] })
  assert.deepEqual(profileQuery('invalid', 'phone,postal,<script>'), { status:'invalid', fields:['phone', 'postal'] })
  assert.deepEqual(profileQuery('ready', 'phone'), { status:undefined, fields:[] })
  assert.deepEqual(profileQuery(['saved'], ['phone']), { status:undefined, fields:[] })
})

test('password and two-step: each method links to where it is managed, and no toggle or claimed state', () => {
  const cases = {
    google:['Google', [['https://myaccount.google.com/security', 'Change password'], ['https://myaccount.google.com/signinoptions/two-step-verification', 'Open Google 2-Step Verification']], /Managed by Google/],
    apple:['Apple', [['https://account.apple.com/', 'Change password']], /Managed by Apple/],
    password:['Email and password', [['/store/account/auth/login?mode=reset', 'Change password']], /choose Forgot password.*Not available yet/],
    other:['Another sign-in provider', [], /Managed by your sign-in provider/],
  }
  for (const [provider, [method, own, says]] of Object.entries(cases)) {
    const markup = render({ ...base, provider }, { profile:saved })
    assert.ok(words(markup).includes('Sign-in method ' + method), provider)
    assert.match(words(markup), says, provider)
    assert.deepEqual(away(markup), [...own, LOGOUT], provider)
    assert.doesNotMatch(markup, /type="checkbox"|role="switch"/, provider)
    assert.doesNotMatch(words(markup), /(two-step|2-step|multi-factor)[^.]*\b(is on|is off|enabled|disabled|set up|active)\b|enroll|MFA/i, provider)
  }
})

test('order history is offered only when there are orders', () => {
  assert.doesNotMatch(render(base, { profile:saved }), /orders|Order history/i)
  assert.deepEqual(away(render({ ...base, orders:true }, { profile:saved })).map(link => link[0]),
    ['/store/account/auth/login?mode=reset', '/store/account/orders', '/store/account/auth/logout'])
})

test('no cart, products or amounts, and no client code of its own', () => {
  for (const details of [undefined, { profile:saved }]) assert.doesNotMatch(render(base, details), /cart|product|subtotal|checkout|<img/i)
  const code = source('settings-panel.tsx')
  assert.doesNotMatch(code, /'use client'|fetch\(|localStorage|useState|useEffect/)
})

// ACCOUNT-1: sections reached by in-page links, one save for personal details and address, and an honest failed read.
const nav = markup => /<nav [^>]*aria-label="Account sections"[^>]*>([\s\S]*?)<\/nav>/.exec(markup)[1]
const section = (markup, id) => new RegExp('<section [^>]*id="' + id + '"[\\s\\S]*?</section>').exec(markup)?.[0] ?? ''

test('in-page links lead to each section there is, and Orders only with orders', () => {
  for (const [orders, ids] of [[false, ['personal-details', 'delivery-address', 'security']], [true, ['personal-details', 'delivery-address', 'security', 'orders']]]) {
    const markup = render({ ...base, orders }, { profile:saved })
    assert.deepEqual(links(nav(markup)).map(link => link[0]), ids.map(id => '#' + id))
    for (const id of ids) assert.match(section(markup, id), /aria-labelledby="[^"]+"[\s\S]*<h2 id="[^"]+"/, id)
    assert.equal(/id="orders"/.test(markup), orders)
  }
  assert.deepEqual(links(nav(render(base, { profile:saved }))).map(link => link[1]), ['Personal details', 'Delivery address', 'Security'])
})

test('one form and one save cover personal details and address, with nothing submitted out of sight', () => {
  const markup = render(base, { profile:saved })
  assert.equal(markup.match(/<form/g).length, 1)
  assert.equal(markup.match(/<button/g).length, 1)
  assert.doesNotMatch(markup, /type="hidden"/)
  const form = /<form[\s\S]*<\/form>/.exec(markup)[0]
  assert.match(section(form, 'personal-details'), /name="firstName"[\s\S]*name="company"/)
  assert.match(section(form, 'delivery-address'), /name="line1"[\s\S]*name="postal"/)
  assert.doesNotMatch(section(form, 'personal-details'), /name="line1"/)
  assert.match(words(form), /Saves your personal details and delivery address\. Save details$/)
})

test('a failed read says so and offers a plain GET retry; it is not the switched-off state and claims no save', () => {
  for (const status of [undefined, 'saved', 'invalid', 'unavailable']) {
    const markup = render(base, { profile:null, status }, true)
    assert.match(markup, /role="alert"[^>]*>[^<]*We couldn&#x27;t load your saved details/)
    assert.deepEqual(links(markup).find(link => link[1] === 'Try again'), ['/store/account', 'Try again'])
    assert.ok(!words(markup).includes(NOT_HERE))
    assert.match(words(markup), /Name Sample Shopper Email shopper@example\.test/)
    assert.doesNotMatch(markup, /<form|<input|<button|are saved|couldn&#x27;t save|id="delivery-address"/)
    assert.deepEqual(links(nav(markup)).map(link => link[0]), ['#personal-details', '#security'])
  }
  const off = render(base, { profile:null })
  assert.ok(words(off).includes(NOT_HERE))
  assert.doesNotMatch(off, /Try again|couldn&#x27;t load/)
})

test('after a redirect, focus goes to the first refused field, else to the outcome message', () => {
  const focused = markup => [...markup.matchAll(/<(\w+) [^>]*autofocus=""[^>]*>/gi)].map(found => found[0])
  const refused = focused(render(base, { profile:saved, status:'invalid', fields:['phone', 'postal'] }))
  assert.equal(refused.length, 1)
  assert.match(refused[0], /name="phone"/)
  assert.match(focused(render(base, { profile:saved, status:'invalid', fields:['work'] }))[0], /name="work"/)
  for (const status of ['saved', 'unavailable', 'invalid']) {
    const found = focused(render(base, { profile:saved, status, fields:[] }))
    assert.equal(found.length, 1, status)
    assert.match(found[0], /tabindex="-1"/i, status)
  }
  assert.equal(focused(render(base, { profile:saved })).length, 0)
})

// A1R: the phone examples broke mid-number at 320px with 200% text, and the address card carried a parcel picture.
test('the phone examples are written in groups, so they wrap between groups and never inside one', () => {
  const markup = render(base, { profile:empty, status:'invalid', fields:['phone'] })
  assert.match(markup, /as 09XX XXX XXXX or \+63 9XX XXX XXXX\./)
  assert.match(markup, /title="09XX XXX XXXX or \+63 9XX XXX XXXX"/)
  assert.doesNotMatch(markup, /09XXXXXXXXX|639XXXXXXXXX/)
})

test('the delivery address card is marked with a house, not a parcel', () => {
  const markup = render(base, { profile:saved })
  assert.match(markup, /id="delivery-address-title"><svg[^>]*data-action-icon="home"/)
})
