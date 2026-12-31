// Milestone A: the one section navigation, used by the shopper account and the merchant console. Offline: the real components;
// gates, session reads and the address book are stand-ins.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement

function compile(path, stubs) {
  const js = ts.transpileModule(readFileSync(new URL('src/app/' + path, storefront), 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const loaded = { exports:{} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id === 'react') return React
    if (id === 'react/jsx-runtime') return load(id)
    if (id in stubs) return stubs[id]
    if (id.endsWith('.module.css')) return { __esModule:true, default:new Proxy({}, { get:(_, name) => String(name) }) }
    assert.fail(`${path}: no stand-in for ${id}`)
  }, loaded, loaded.exports)
  return loaded.exports
}

const link = { __esModule:true, default:({ prefetch:_, ...props }) => h('a', props) }
const icon = { __esModule:true, default:({ name }) => h('svg', { 'data-icon':name }) }
const sectionNav = compile('components/section-nav.tsx', { 'next/link':link, './action-icon':icon })
const items = html => [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>|<button[^>]*>([\s\S]*?)<\/button>/g)]
  .map(found => [(found[2] ?? found[3]).replace(/<[^>]+>/g, ''), /href="([^"]*)"/.exec(found[1] ?? '')?.[1] ?? null])
const current = html => [...html.matchAll(/<a [^>]*aria-current="page"[^>]*>([\s\S]*?)<\/a>/g)].map(m => m[1].replace(/<[^>]+>/g, ''))

function merchant({ presentation = true, publication = true, quote = true, ...props }) {
  const { default:Nav } = compile('(merchant)/merchant-nav.tsx', {
    '../components/section-nav':{ __esModule:true, default:sectionNav.default },
    '../components/action-icon':icon, '../store/pending-button':{ __esModule:true, default:({ children, icon }) => h('button', null, icon, children) },
    '../offer':{ quoteProofEnabled:() => quote }, './actions':{ signOutApplicant:'/sign-out' },
    './session':{ presentationEnabled:() => presentation, publicationEnabled:() => publication },
  })
  return renderToStaticMarkup(h(Nav, props))
}

test('merchant navigation: every entry for a named shop with every gate on, and each has an icon', () => {
  const html = merchant({ current:'/onboarding', shop:true })
  assert.deepEqual(items(html), [['Setup', '/onboarding'], ['Presentation', '/onboarding/presentation'], ['Preview', '/onboarding/preview'],
    ['Publish', '/onboarding/publish'], ['Versions', '/onboarding/publish/versions'], ['Quote', '/onboarding/quote'], ['Help', '/help'],
    ['View store', '/store'], ['Sign out', null]])
  assert.equal((html.match(/data-icon=/g) ?? []).length, 9)
  assert.deepEqual(current(html), ['Setup'])
  assert.match(html, /<aside[^>]*aria-label="Merchant workspace"/)
})

test('merchant navigation: a gate that is off, or a shop without a name, leaves no link to a closed page', () => {
  const names = options => items(merchant({ current:'/onboarding', ...options })).map(item => item[0])
  assert.deepEqual(names({ shop:false }), ['Setup', 'Quote', 'Help', 'View store', 'Sign out'])
  assert.deepEqual(names({ shop:true, publication:false }), ['Setup', 'Presentation', 'Preview', 'Quote', 'Help', 'View store', 'Sign out'])
  assert.deepEqual(names({ shop:true, presentation:false, publication:false, quote:false }), ['Setup', 'Help', 'View store', 'Sign out'])
})

async function account({ email = 'sample@example.test', enabled = true, book = [], current:at = '/store/account/orders', addresses } = {}) {
  const asked = []
  const { default:Frame } = compile('store/account/account-frame.tsx', {
    '../../components/section-nav':{ __esModule:true, default:sectionNav.default }, '../../components/action-icon':icon,
    './identity':{ shopperEmail:async () => email },
    './ownership':{ ownershipEnabled:() => enabled },
    './auth0':{ buyerAuth:() => ({ getSession:async () => ({ user:{ sub:'s' }, internal:{ sid:'i' } }) }) },
    './addresses':{ addressBook:async (buyer, query) => { asked.push(query.purpose); return book } },
  })
  const html = renderToStaticMarkup(await Frame({ current:at, addresses, children:h('p', null, 'page body') }))
  return { html, asked }
}

test('account navigation: the sections, the current one, and sign out', async () => {
  const { html } = await account()
  assert.deepEqual(items(html), [['Your account', '/store/account'], ['Personal details', '/store/account#personal-details'],
    ['Addresses', '/store/account/addresses'], ['Orders', '/store/account/orders'], ['Order updates', '/store/account/notifications'],
    ['Account security', '/store/account/security'], ['Sign out', '/store/account/auth/logout']])
  assert.deepEqual(current(html), ['Orders'])
  assert.match(html, /<nav[^>]*aria-label="Account sections"/)
  assert.match(html, /page body/)
})

test('account navigation: closed pages are left out, and a caller that knows the address book is not asked again', async () => {
  const names = async options => items((await account(options)).html).map(item => item[0])
  assert.deepEqual(await names({ enabled:false }), ['Your account', 'Personal details', 'Account security', 'Sign out'])
  for (const book of ['refused', 'unavailable']) assert.ok(!(await names({ book })).includes('Addresses'), book)
  const known = await account({ addresses:false })
  assert.deepEqual(known.asked, [])
  assert.ok(!known.html.includes('/store/account/addresses'))
})

test('account navigation: without a signed-in shopper only the page is shown', async () => {
  const { html, asked } = await account({ email:null })
  assert.equal(html, '<p>page body</p>')
  assert.deepEqual(asked, [])
})

test('expired merchant views keep the page to return to', () => {
  const review = readFileSync(new URL('src/app/(merchant)/onboarding/publish/publish-review.tsx', storefront), 'utf8')
  const quote = readFileSync(new URL('src/app/(merchant)/onboarding/quote/quote-status.tsx', storefront), 'utf8')
  assert.doesNotMatch(review + quote, /href="\/sign-in"/)
  // These folders import nothing outside themselves, so the address is written out; the sign-in page accepts only listed paths.
  assert.match(quote, /href="\/sign-in\?return=%2Fonboarding%2Fquote"/)
  assert.match(review, /new URLSearchParams\(\{return:back\}\)/)
})
