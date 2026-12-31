// DX-2b: shopper and merchant sign-in in palette B. The merchant sign-in moves out of the merchant console into an (access) group on the site frame, its styles are
// split out of merchant.module.css, the account menu gets its "Shopper account" label, supplier link and ink-coloured trigger. Compiles the real sources and renders static markup.
// Needs the installed storefront dependencies; no backend, database, provider or network.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const read = path => readFileSync(new URL('src/app/' + path, storefront), 'utf8')
const has = path => existsSync(new URL('src/app/' + path, storefront))

// ---- A small module loader: compiles the real source files and resolves relative imports; everything else must be stubbed. ----
const styleStub = { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
const runtime = { 'react/jsx-runtime': load('react/jsx-runtime'), react: React }
const nextLink = { __esModule: true, default: ({ prefetch: _p, ...props }) => h('a', props) }
const plain = name => ({ __esModule: true, default: () => h('div', { 'data-stub': name }) })
const sourcePath = path => ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map(ext => path + ext).find(candidate => existsSync(new URL('src/' + candidate, storefront)))
function loader(overrides = {}) {
  const cache = new Map()
  const run = path => {
    if (cache.has(path)) return cache.get(path).exports
    const js = ts.transpileModule(readFileSync(new URL('src/' + path, storefront), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
    const loaded = { exports: {} }
    cache.set(path, loaded)
    new Function('require', 'module', 'exports', js)(id => {
      if (id.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
      if (id in runtime) return runtime[id]
      if (id === 'next/link') return nextLink
      if (id === 'server-only') return {}
      assert.ok(id.startsWith('.'), path + ': unexpected import ' + id)
      if (id.endsWith('.module.css')) return styleStub
      const resolved = sourcePath(normalize(join(dirname(path), id)))
      assert.ok(resolved, path + ': cannot resolve ' + id)
      if (resolved in overrides) return overrides[resolved]
      return run(resolved)
    }, loaded, loaded.exports)
    return loaded.exports
  }
  return run
}
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/’/g, "'").replace(/\s+/g, ' ').trim()
async function withEnv(env, run) {
  const before = {}
  for (const key of Object.keys(env)) { before[key] = process.env[key]; if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key] }
  try { return await run() } finally { for (const key of Object.keys(env)) { if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key] } }
}

const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '')
const oldNames = /--(?:ivory|muted-text|edge-line|brand-[a-z]+|gold|radius-control|radius-frame|motion-panel|motion-ease|font-brand)\b/
const cleanStyles = (file, what = file) => {
  const css = stripComments(read(file))
  assert.doesNotMatch(css, oldNames, `${what} reads an old token name`)
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, `${what} has a hard-coded colour`)
  assert.doesNotMatch(css, /Georgia|Liberation Serif|serif\b/i, `${what} sets a serif face`)
  assert.doesNotMatch(css, /color-scheme|prefers-color-scheme/, `${what} sets a colour scheme`)
}

// ---- Structure: the merchant sign-in is its own group on the site frame ----
test('structure: /sign-in lives in (access), on the site frame, and its return-path moved with it', () => {
  for (const file of ['(access)/layout.tsx', '(access)/sign-in/page.tsx', '(access)/sign-in/return-path.ts']) assert.ok(has(file), `${file} exists`)
  for (const file of ['(merchant)/sign-in/page.tsx', '(merchant)/sign-in/return-path.ts']) assert.ok(!has(file), `${file} is gone`)
  assert.ok(has('(merchant)/layout.tsx'), 'the merchant console keeps its own layout')
  const layout = read('(access)/layout.tsx')
  assert.match(layout, /<SiteFrame\b/); assert.match(layout, /kind="site"/)
  assert.doesNotMatch(layout, /shop-palette|merchant\.module|Merchant console/)
})

test('structure: the (access) layout wraps its page in the site frame with the merchant sign-in action', async () => {
  const frame = { __esModule: true, default: props => h('div', { 'data-frame': props.kind, 'data-signed-in': String(props.signedIn) }, props.children) }
  for (const applicant of [null, { id: 'a' }]) {
    const Layout = loader({
      'app/components/site-frame.tsx': frame,
      'app/(merchant)/session.ts': { readApplicant: async () => applicant },
      'app/offer.ts': { quoteActionEnabled: () => false },
    })('app/(access)/layout.tsx').default
    const markup = renderToStaticMarkup(await Layout({ children: h('p', null, 'inside') }))
    assert.match(markup, /data-frame="site"/); assert.match(markup, new RegExp(`data-signed-in="${Boolean(applicant)}"`)); assert.match(markup, /inside/)
  }
})

test('structure: nothing in the source or the scripts still imports the old sign-in location', () => {
  const found = []
  const walk = dir => { for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.next') continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) walk(path)
    else if (/\.(tsx?|mjs|js)$/.test(entry) && /\(merchant\)\/sign-in|\.\.\/sign-in\/return-path|\.\/sign-in\/return-path/.test(readFileSync(path, 'utf8'))) found.push(path)
  } }
  walk(fileURLToPath(new URL('src/app/', storefront)))
  walk(fileURLToPath(new URL('../../scripts/', storefront)))
  const self = found.filter(path => !path.endsWith('dx-2b-access.test.mjs'))
  assert.deepEqual(self, [])
})

// ---- Entry styles: split out of merchant.module.css, palette B ----
const entryClasses = ['entry', 'modes', 'indicator', 'swap', 'social', 'divider', 'methodNote']
test('entry styles: their own module, in palette B role names, no longer inside merchant.module.css', () => {
  assert.ok(has('(merchant)/entry.module.css'), '(merchant)/entry.module.css exists')
  cleanStyles('(merchant)/entry.module.css')
  const entry = stripComments(read('(merchant)/entry.module.css')), merchant = stripComments(read('(merchant)/merchant.module.css'))
  for (const name of entryClasses) {
    assert.match(entry, new RegExp(`\\.${name}\\b`), `entry.module.css styles .${name}`)
    assert.doesNotMatch(merchant, new RegExp(`(?:^|[\\s,>])\\.${name}\\b`, 'm'), `merchant.module.css no longer styles .${name}`)
  }
  for (const file of ['(merchant)/access-form.tsx', '(merchant)/entry-switch.tsx']) {
    const source = read(file)
    assert.match(source, /from '\.\/entry\.module\.css'/, `${file} reads the entry styles`)
    assert.doesNotMatch(source, /merchant\.module\.css/, `${file} no longer reads the console styles`)
  }
})

test('entry styles: the entry sets its own page, heading and control styles because it is no longer inside the console wrapper', () => {
  const css = stripComments(read('(merchant)/entry.module.css'))
  assert.match(css, /\.entry\s+h1/); assert.match(css, /\.entry\s+(?:form\s+)?(?:input|label)/); assert.match(css, /\.entry[^{]*button/)
  assert.match(css, /:focus-visible/); assert.match(css, /prefers-reduced-motion/)
  // globals.css sets Georgia on every h1, so the entry title must name the page font itself.
  assert.match(css, /\.entry h1 \{[^}]*font-family:\s*var\(--font\)/)
})

// ---- Shopper account pages ----
test('shopper account: styles in role names, and the page says "Shopper account"', () => {
  for (const file of ['store/account/account.module.css', 'store/account/entry-panel.module.css']) cleanStyles(file)
  assert.match(read('store/account/entry-panel.tsx'), /<p>Shopper account<\/p>/)
  assert.doesNotMatch(read('store/account/entry-panel.tsx'), /Buyer account/)
  assert.match(read('store/account/page.tsx'), /title:'Shopper account \| Merqloom Store'/)
})

// ---- The account menu ----
const link = { __esModule: true, default: ({ prefetch: _p, ...props }) => h('a', props) }
function renderMenu(props) {
  const source = ts.transpileModule(read('components/account-menu-panel.tsx'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', source)(id => {
    if (id.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
    if (id in runtime) return runtime[id]
    if (id === 'next/link') return link
    if (id === 'next/navigation') return { usePathname: () => '/store', useSearchParams: () => new URLSearchParams() }
    if (id === '../store/account/return-path') return { shopperReturn: path => path }
    if (id.endsWith('.module.css')) return styleStub
    assert.fail('unexpected import ' + id)
  }, mod, mod.exports)
  return renderToStaticMarkup(h(mod.exports.default, props))
}
const hrefs = markup => Object.fromEntries([...markup.matchAll(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/g)].map(([, href, label]) => [label, href]))

test('menu: every state offers "Become a supplier", pointing at /start/supplier', () => {
  for (const props of [{ email: null, merchant: false, orders: false }, { email: 'b@example.test', merchant: false, orders: true }, { email: null, merchant: true, orders: false }]) {
    assert.equal(hrefs(renderMenu(props))['Become a supplier'], '/start/supplier', JSON.stringify(props))
  }
})

test('menu: a signed-in merchant sees setup and no shopper login', () => {
  const merchant = renderMenu({ email: null, merchant: true, orders: false })
  // SESSION + TOAST v1: the label names whose links follow, so it shows only when a shopper is signed in too.
  assert.doesNotMatch(merchant, /Shopper account/)
  assert.doesNotMatch(merchant, />Sign in<|>Create account<|>Your account</)
  assert.equal(hrefs(merchant)['Shop setup'], '/onboarding')
  assert.doesNotMatch(renderMenu({ email: null, merchant: false, orders: false }), /Shopper account/)
  assert.doesNotMatch(renderMenu({ email: 'b@example.test', merchant: false, orders: true }), /Shopper account/)
})

test('menu: with merchant and shopper both signed in, "Shopper account" comes before the shopper links', () => {
  const both = renderMenu({ email: 'b@example.test', merchant: true, orders: true })
  const label = both.search(/<p[^>]*>Shopper account<\/p>/)
  assert.ok(label >= 0, 'the label shows')
  for (const href of ['/store/account"', '/store/account/orders"', '/store/account/auth/logout"']) assert.ok(both.indexOf(href) > label, href)
  assert.equal(hrefs(both)['Shop setup'], '/onboarding')
})

test('menu: the trigger is ink like Cart, accent only on hover and while open, in role names', () => {
  cleanStyles('components/account-menu.module.css')
  const css = stripComments(read('components/account-menu.module.css'))
  const rule = selector => (css.match(new RegExp(`(?:^|\\n)\\s*${selector.replace(/[.[\]()*+?^$|\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`)) ?? [])[1] ?? ''
  assert.match(rule('.menu summary'), /color:\s*var\(--ink\)/)
  assert.doesNotMatch(rule('.menu summary'), /var\(--accent\)/)
  const hover = rule('.menu summary:hover, .menu[open] summary')
  assert.match(hover, /color:\s*var\(--accent\)/, 'accent on hover and while open')
})
