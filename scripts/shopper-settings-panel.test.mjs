// SETTINGS · the signed-in shopper's account panel: identity and security only. Compiles the real component; no server or browser.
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
function render(profile) {
  const icon = compile(new URL('../../components/action-icon.tsx', account), { './action-icon.module.css':styles })
  const panel = compile(new URL('settings-panel.tsx', account), { '../../components/action-icon':icon, './settings-panel.module.css':styles })
  return renderToStaticMarkup(h(panel.default, { profile }))
}
const words = markup => markup.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim()
const links = markup => [...markup.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)].map(found => [found[1], words(found[2])])
const base = { name:'Sample Shopper', email:'shopper@example.test', emailVerified:true, provider:'password', orders:false }
const LOGOUT = ['/store/account/auth/logout', 'Sign out']

test('personal details are the supplied fields, under one Your account heading', () => {
  const markup = render(base)
  assert.equal(markup.match(/<h1/g).length, 1)
  assert.match(markup, /<h1>Your account<\/h1>/)
  assert.match(words(markup), /Name Sample Shopper Email shopper@example\.test Verified/)
})

test('a missing field is left out, and nothing is said about verification unless it is known', () => {
  const bare = words(render({ provider:'other', orders:false }))
  assert.doesNotMatch(bare, /\bName\b|Email|[Vv]erified|undefined|null/)
  assert.match(bare, /did not share a name or email/)
  assert.match(words(render({ ...base, emailVerified:false })), /shopper@example\.test Not verified/)
  assert.doesNotMatch(words(render({ ...base, emailVerified:undefined })), /[Vv]erified/)
})

test('each sign-in method names itself and offers only its own way to change the password', () => {
  const cases = {
    google:['Google', [['https://myaccount.google.com/security', 'Open Google security settings'], ['https://myaccount.google.com/signinoptions/two-step-verification', 'Open Google 2-Step Verification']]],
    apple:['Apple', [['https://account.apple.com/', 'Open your Apple Account']]],
    password:['Email and password', [['/store/account/auth/login?mode=reset', 'Open the sign-in page']]],
    other:['Another sign-in provider', []],
  }
  for (const [provider, [method, own]] of Object.entries(cases)) {
    const markup = render({ ...base, provider })
    assert.ok(words(markup).includes('Sign-in method ' + method), provider)
    assert.ok(words(markup).includes('Password and two-step verification'), provider)
    assert.deepEqual(links(markup), [...own, LOGOUT], provider)
  }
  assert.match(words(render(base)), /open the sign-in page and choose Forgot password\. Two-step verification cannot be managed here\./)
})

test('order history is offered only when there are orders, and the route exists', () => {
  assert.doesNotMatch(render(base), /orders|Order history/i)
  const markup = render({ ...base, orders:true })
  assert.deepEqual(links(markup).map(link => link[0]), ['/store/account/auth/login?mode=reset', '/store/account/orders', '/store/account/auth/logout'])
  assert.ok(source('orders/page.tsx'))
})

test('no cart, products or amounts, no multi-factor claim, no dead control, no client code', () => {
  for (const provider of ['google', 'apple', 'password', 'other']) for (const orders of [false, true]) {
    const markup = render({ ...base, provider, orders })
    assert.doesNotMatch(markup, /cart|product|subtotal|checkout|<img/i)
    assert.doesNotMatch(words(markup), /(two-step|2-step|multi-factor)[^.]*\b(on|off|enabled|disabled|set up|active)\b|enroll|MFA/i)
    assert.doesNotMatch(markup, /<button|<input|<form|disabled|href="#"/)
  }
  const code = source('settings-panel.tsx')
  assert.doesNotMatch(code, /'use client'|fetch\(|localStorage|useState|useEffect/)
  assert.match(code, /import type \{[^}]*\} from '\.\/settings-profile'/)
})
