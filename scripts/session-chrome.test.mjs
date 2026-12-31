// SESSION-CHROME · public pages show the shopper Account menu to a signed-in shopper. Compiles the real frame, header,
// mobile menu and Account menu; the two session reads are stand-ins that count their calls.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const root = new URL('../apps/storefront/', import.meta.url)
const storefront = createRequire(new URL('package.json', root))
const ts = storefront('typescript'), React = storefront('react')
const { renderToStaticMarkup } = storefront('react-dom/server')
const h = React.createElement

function load(path, modules) {
  const file = new URL('src/' + path, root)
  assert.ok(existsSync(file), path + ' does not exist')
  const js = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions:{ module:ts.ModuleKind.CommonJS,
    target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX, esModuleInterop:true } }).outputText
  const exports = {}
  new Function('exports', 'require', 'module', js)(exports, name => {
    if (name.endsWith('/action-icon') || name === './action-icon') return { __esModule:true, default:() => null }
    if (Object.hasOwn(modules, name)) return modules[name]
    if (name === 'react/jsx-runtime') return storefront(name)
    if (name === 'react') return React
    if (name.endsWith('.css')) return { __esModule:true, default:new Proxy({}, { get:(_, key) => String(key) }) }
    assert.fail('unexpected import ' + name + ' in ' + path)
  }, { exports })
  return exports
}

const stub = value => ({ __esModule:true, default:value })
const link = stub(({ prefetch:_, ...props }) => h('a', props))

// An async server component cannot be rendered by renderToStaticMarkup, so it is awaited here and its result rendered.
async function resolve(node) {
  if (Array.isArray(node)) return Promise.all(node.map(resolve))
  if (!React.isValidElement(node)) return node
  if (typeof node.type === 'function' && node.type.constructor.name === 'AsyncFunction') return resolve(await node.type(node.props))
  if (node.props.children === undefined && node.props.account === undefined) return node
  const props = {}
  if (node.props.account !== undefined) props.account = await resolve(node.props.account)
  const children = await resolve(node.props.children)
  return Array.isArray(children) ? React.cloneElement(node, props, ...children) : React.cloneElement(node, props, children)
}

// email: null is signed out, '' is a sign-in that shared no email.
async function page({ email = null, merchant = false, kind = 'landing' } = {}) {
  const reads = { shopper:0, merchant:0 }
  const identity = { shopperEmail:async () => { reads.shopper++; return email } }
  const Panel = load('app/components/account-menu-panel.tsx', {
    'next/link':link, 'next/navigation':{ usePathname:() => '/', useSearchParams:() => new URLSearchParams() },
    '../store/account/return-path':load('app/store/account/return-path.ts', {}),
  }).default
  const AccountMenu = load('app/components/account-menu.tsx', {
    '../store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => false },
    '../(merchant)/session':{ readApplicant:async () => { reads.merchant++; return merchant ? {} : null } },
    '../store/account/identity':identity, '../store/account/ownership':{ ownershipEnabled:() => true },
    './account-menu-panel':stub(Panel),
  }).default
  const content = load('app/components/site-content.ts', {})
  const SiteMenu = load('app/components/site-menu.tsx', {
    'next/link':link, '../store/navigation-pending':stub(() => null), './site-content':content,
  }).default
  const SiteHeader = load('app/components/site-header.tsx', {
    'next/link':link, './appearance':{ Appearance:() => h('i', { 'data-appearance-control':'' }) }, './brand':stub(() => h('b')),
    './site-content':content, './site-menu':stub(SiteMenu),
  }).default
  const SiteFrame = load('app/components/site-frame.tsx', {
    './site-footer':stub(() => null), './site-header':stub(SiteHeader), './account-menu':stub(AccountMenu),
    '../store/account/identity':identity,
    '../store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => false },
  }).default
  const tree = await resolve(h(SiteFrame, { signedIn:merchant, kind, action:'Go', destination:'/x' }, 'body'))
  const html = renderToStaticMarkup(tree)
  const header = /<header[\s\S]*<\/header>/.exec(html)[0]
  return { reads, header, mobile:/<nav aria-label="Mobile"[\s\S]*?<\/nav>/.exec(header)[0] }
}
const shopperEntry = /<a [^>]*href="\/store\/account"[^>]*>Your account<\/a>/

test('signed out: the header has no Account menu and no account entry, and only the shopper is read', async () => {
  for (const merchant of [false, true]) {
    const { header, mobile, reads } = await page({ merchant })
    assert.doesNotMatch(header, /<summary>Account|\/store\/account|data-account-slot/, String(merchant))
    assert.doesNotMatch(mobile, shopperEntry)
    assert.deepEqual(reads, { shopper:1, merchant:0 })
  }
})

test('signed in: the header has the Account menu with Sign out, and no shopper Sign in or Create account', async () => {
  for (const email of ['one@example.test', '']) for (const kind of ['landing', 'site']) {
    const { header } = await page({ email, kind })
    assert.match(header, /<summary>Account<\/summary>/, kind + email)
    assert.match(header, /auth\/logout/)
    assert.doesNotMatch(header, /auth\/login|>Sign in<|>Create account</)
    assert.match(header, email ? /Signed in as one@example\.test/ : />Signed in</)
  }
})

test('signed in: each session is read once per page', async () => {
  for (const merchant of [false, true]) {
    const { reads } = await page({ email:'one@example.test', merchant })
    assert.deepEqual(reads, { shopper:1, merchant:0 }, 'the merchant answer comes from the page, not a second read')
  }
})

test('signed in: the mobile menu has the shopper account entry', async () => {
  for (const email of ['one@example.test', '']) assert.match((await page({ email })).mobile, shopperEntry)
})

test('merchant entry is available to guests, setup to merchants and neither to shoppers', async () => {
  for (const email of [null, 'one@example.test']) for (const merchant of [false, true]) {
    const { header, mobile } = await page({ email, merchant })
    for (const shown of [header, mobile]) {
      if (email && !merchant) assert.doesNotMatch(shown, /Merchant sign-in|Shop setup/)
      else assert.match(shown, merchant ? />Shop setup<\/a>/ : />Merchant sign-in<\/a>/, `${email} ${merchant}`)
    }
    assert.match(header, />Start selling<\/a>/)
    assert.equal(/>Shopper account</.test(header), Boolean(email) && merchant)
  }
})

test('the store header still reads both sessions itself', async () => {
  let reads = 0
  const AccountMenu = load('app/components/account-menu.tsx', {
    '../store/account/sign-in/active-supplier':{ activeSupplierBuyer:async () => false },
    '../(merchant)/session':{ readApplicant:async () => { reads++; return null } },
    '../store/account/identity':{ shopperEmail:async () => { reads++; return null } },
    '../store/account/ownership':{ ownershipEnabled:() => true }, './account-menu-panel':stub(() => null),
  }).default
  await AccountMenu({})
  assert.equal(reads, 2)
})
