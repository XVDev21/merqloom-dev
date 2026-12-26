// DX-2a: the store (layout, catalog, product, cart, checkout, confirmation, support) in palette B, the wording sheet, and the one shared
// test-mode notice. Compiles the real source files and renders static markup; only the framework, the session and shared controls are stubbed.
// Needs the installed storefront dependencies; no backend, database, provider or network.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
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
const testMode = { MERQLOOM_CHECKOUT_MODE: 'simulation', MERQLOOM_TEST_DISPOSABLE: 'yes', MERQLOOM_MQ203A_DISPOSABLE: undefined }
const liveMode = { MERQLOOM_CHECKOUT_MODE: undefined, MERQLOOM_TEST_DISPOSABLE: undefined, MERQLOOM_MQ203A_DISPOSABLE: undefined }

// ---- Colour: the store is in the shared palette scope ----
const storeStyles = ['store/store.module.css', 'store/transaction.module.css', 'store/shop-introduction.module.css', 'store/account/orders/orders.module.css']
const stripComments = css => css.replace(/\/\*[\s\S]*?\*\//g, '')

test('palette: the shared scope is components/palette.module.css and still sets no colour scheme', () => {
  assert.ok(has('components/palette.module.css'), 'components/palette.module.css exists')
  assert.ok(!has('components/site-palette.module.css'), 'the DX-1 name is gone')
  const css = stripComments(read('components/palette.module.css'))
  assert.doesNotMatch(css, /color-scheme|prefers-color-scheme/)
  for (const name of ['canvas', 'surface', 'wash-1', 'wash-2', 'ink', 'muted', 'line', 'edge', 'accent', 'action', 'on-action', 'danger', 'alert-surface', 'focus-color'])
    assert.match(css, new RegExp(`--${name}:`), `--${name} is defined in the scope`)
})

test('palette: the scope also maps every old name that shared files inside the store still read', () => {
  const css = stripComments(read('components/palette.module.css'))
  for (const name of ['ivory', 'muted-text', 'edge-line', 'brand-forest', 'brand-mist', 'brand-emerald', 'font-brand', 'radius-control', 'radius-frame'])
    assert.match(css, new RegExp(`--${name}:`), `old name --${name} is mapped`)
})

test('palette: the store layout uses the shared scope, the sage palette is not imported anywhere under store/', () => {
  const layout = read('store/layout.tsx')
  assert.match(layout, /components\/palette\.module\.css/)
  const walk = dir => readdirSync(new URL('src/app/' + dir, storefront)).flatMap(name => {
    const path = dir + '/' + name
    return statSync(new URL('src/app/' + path, storefront)).isDirectory() ? walk(path) : [path]
  })
  const users = walk('store').filter(path => /\.(tsx?|css)$/.test(path) && /shop-palette/.test(read(path)))
  assert.deepEqual(users, [], 'no file under store/ imports shop-palette')
})

test('palette: the store stylesheets read the final role names only, no hard-coded colour, no Georgia, no colour scheme', () => {
  const old = /--(?:ivory|muted-text|edge-line|brand-[a-z]+|gold|radius-control|radius-frame|motion-panel|motion-ease|font-brand)\b/
  for (const file of storeStyles) {
    const css = stripComments(read(file))
    assert.doesNotMatch(css, old, `${file} reads an old token name`)
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, `${file} has a hard-coded colour`)
    assert.doesNotMatch(css, /Georgia|Liberation Serif|serif\b/i, `${file} sets a serif face (only the wordmark keeps Georgia)`)
    assert.doesNotMatch(css, /color-scheme|prefers-color-scheme/, `${file} sets a colour scheme`)
  }
})

test('palette: the store does not redefine the shared gutter token', () => {
  assert.doesNotMatch(stripComments(read('store/store.module.css')), /^\s*--gutter:/m)
})

// ---- The shared test-mode notice ----
const noticeText = 'Test mode. Orders placed here are tests. No payment is taken and nothing is delivered.'
test('notice: the shared component says the same thing everywhere, and only in test mode', async () => {
  assert.ok(has('store/test-mode-notice.tsx'), 'store/test-mode-notice.tsx exists')
  const Notice = loader()('app/store/test-mode-notice.tsx').default
  const shown = await withEnv(testMode, async () => renderToStaticMarkup(await Notice({})))
  assert.equal(text(shown), noticeText)
  assert.match(shown, /data-simulation-notice/, 'the attribute the guarded browser specs look for is kept')
  assert.equal(await withEnv(liveMode, async () => renderToStaticMarkup(await Notice({}))), '', 'nothing outside test mode')
  assert.equal(await withEnv({ ...testMode, MERQLOOM_TEST_DISPOSABLE: undefined }, async () => renderToStaticMarkup(await Notice({}))), '', 'nothing without a disposable stack')
  assert.equal(text(await withEnv(liveMode, async () => renderToStaticMarkup(await Notice({ also: true })))), noticeText, 'a synthetic product is disclosed whatever the mode')
  assert.equal(await withEnv(liveMode, async () => renderToStaticMarkup(await Notice({ also: false }))), '')
})

test('notice: the catalog, product, checkout, confirmation and order pages show the shared component and no inline phrase', () => {
  for (const file of ['store/page.tsx', 'store/[handle]/page.tsx', 'store/checkout/page.tsx', 'store/confirmation/page.tsx', 'store/account/orders/page.tsx', 'store/account/orders/[id]/page.tsx']) {
    const source = read(file)
    assert.match(source, /import TestModeNotice from ['"][./]+\/test-mode-notice['"]/, `${file} imports the notice`)
    assert.match(source, /<TestModeNotice\b[^>]*\/>/, `${file} renders the notice`)
  }
})

// ---- Wording sheet (section 8.2 of the brief): the words a shopper reads on the store pages ----
const wordingFiles = ['store/page.tsx', 'store/[handle]/page.tsx', 'store/cart/page.tsx', 'store/checkout/page.tsx', 'store/checkout/checkout-form.tsx', 'store/confirmation/page.tsx', 'store/support/page.tsx', 'store/layout.tsx', 'store/test-mode-notice.tsx', 'store/account/orders/page.tsx', 'store/account/orders/[id]/page.tsx']
// String literals and JSX text only, so identifiers such as isSimulationCheckout are not read as copy.
const copyOf = source => {
  // Values compared against an environment variable are configuration, not copy.
  const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/process\.env\.\w+\s*[!=]==?\s*(['"])[^'"]*\1/g, 'process.env.X')
  const literals = [...code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(match => match[2]).filter(value => !/^[./@]|^next\/|^react/.test(value))
  const jsx = [...code.matchAll(/>([^<>{}]+)</g)].map(match => match[1])
  return [...literals, ...jsx].join('\n')
}
test('wording: no demo, fictional, simulated, synthetic, future-only or "Studio" copy on the store pages', () => {
  const banned = /simulat(?:ed|ion|e)\b|\bfictional\b|\bdemo\b|\bsynthetic\b|not (?:yet )?available|\bnot yet\b|coming soon|\bStudio\b/i
  for (const file of wordingFiles) {
    const copy = copyOf(read(file))
    // The order history's refusal is a real state of an account without orders access, not future-only copy; DX-O asserts it word for word.
    const found = copy.split('\n').filter(line => banned.test(line) && line !== 'Orders are not available for this account.')
    assert.deepEqual(found, [], `${file} has banned copy`)
  }
})

test('wording: the sheet\'s replacements are in place on cart, checkout and confirmation', () => {
  const cart = read('store/cart/page.tsx'), checkout = read('store/checkout/page.tsx'), confirmation = read('store/confirmation/page.tsx')
  assert.match(cart, /Your order is ready to view\./)
  assert.match(cart, /Keep this cart while we check your order\./)
  assert.match(cart, /This cart is saved to your account\./)
  assert.doesNotMatch(cart, /Checkout from your account/)
  assert.match(checkout, /The payment could not be prepared for this total\. Please try again\./)
  assert.match(checkout, /Review your details before placing your order\./)
  assert.match(checkout, /Keep this cart while we check whether your order was placed\./)
  assert.match(checkout, /We haven.t confirmed the result yet\. Check the same cart to see whether the order was placed\./)
  assert.match(checkout, />\s*Check order status|'Check order status'|"Check order status"/)
  assert.match(confirmation, /is confirmed\./)
  assert.doesNotMatch(read('store/page.tsx') + read('store/[handle]/page.tsx'), /Orders are simulated|Fictional product/)
})

test('wording: the checkout form asks for test details in test mode and for contact details otherwise, and always says to review the total', async () => {
  const Form = loader({ 'app/store/pending-button.tsx': { __esModule: true, default: ({ children }) => h('button', null, children) } })('app/store/checkout/checkout-form.tsx').default
  const render = testModeProp => text(renderToStaticMarkup(h(Form, { initialInvalid: [], initialValues: {}, testMode: testModeProp })))
  const test_ = render(true), live = render(false)
  assert.match(test_, /Use test contact details and an address in the Philippines\./)
  assert.match(live, /Enter your contact details and an address in the Philippines\./)
  for (const copy of [test_, live]) {
    assert.match(copy, /Review the total before placing your order\./)
    assert.doesNotMatch(copy, /simulated|fictional/i)
  }
})

// ---- The header ----
test('header: the store header links to Merqloom, not "Studio", and keeps the account menu, cart and appearance control', () => {
  const Layout = loader({
    'app/components/appearance.tsx': { __esModule: true, Appearance: () => h('i', { 'data-stub': 'appearance' }) },
    'app/components/account-menu.tsx': plain('account-menu'),
  })('app/store/layout.tsx').default
  const markup = renderToStaticMarkup(Layout({ children: h('p', null, 'body') }))
  assert.doesNotMatch(markup, /Studio/)
  assert.match(markup, /<a [^>]*href="\/"[^>]*>Merqloom<\/a>/)
  assert.match(markup, /data-stub="account-menu"/)
  assert.match(markup, /href="\/store\/cart"/)
  assert.match(markup, /data-stub="appearance"/)
  assert.match(markup, /class="site store"/, 'the shared palette scope wraps the store')
  assert.doesNotMatch(markup, /sage/)
})

// F2 (QA-01 finding): at 320px with 200% text the featured block and the catalog heading were cut off at the right edge.
// The single narrow column could not shrink below its widest word, so the block's own clipping hid the rest, and the two big headings
// outgrew the screen. The fix lets the column shrink and caps those two sizes by the screen width; the sizes at 100% do not change.
test('F2: the narrow featured block can shrink and its text may wrap as a last resort', () => {
  const css = stripComments(read('store/store.module.css'))
  // The narrow-screen block that holds the featured rule (several blocks share the 650px breakpoint).
  const blocks = css.split(/@media\s*\(max-width:\s*650px\)/).slice(1).map(part => part.match(/^\s*\{([\s\S]*?)\n\}/)?.[1] ?? '')
  const narrow = blocks.map(block => block.match(/\.shopFeature\s*\{([^}]*)\}/)?.[1]).find(Boolean) ?? ''
  assert.match(narrow, /grid-template-columns:\s*minmax\(0,\s*1fr\)/, 'the narrow column may shrink')
  const text = css.match(/\.shopFeature\s*>\s*div\s*\{([^}]*)\}/)?.[1] ?? ''
  assert.match(text, /min-width:\s*0/)
  // break-word, not anywhere: anywhere also shrinks the minimum width of the action link, which then broke "Explore" inside itself at 320px (F2 after run).
  assert.match(text, /overflow-wrap:\s*break-word/)
  assert.doesNotMatch(text, /overflow-wrap:\s*anywhere/)
})

test('F2: the featured heading and the catalog heading are capped by the screen width plus the text size, so enlarged text still enlarges them (WCAG 1.4.4), with their usual sizes inside the cap', () => {
  const css = stripComments(read('store/store.module.css'))
  assert.match(css, /\.store\s+\.shopFeature\s+h2\s*\{[^}]*font-size:\s*min\(clamp\(2\.4rem,\s*5vw,\s*4\.8rem\),\s*calc\(7vw\s*\+\s*1\.2rem\)\)/)
  assert.doesNotMatch(css, /font-size:\s*min\([^;]*,\s*\d+vw\)/, 'a cap made only of viewport units stops text resize')
  assert.match(css, /\.store\s+\.catalogIntro\s+h1\s*\{[^}]*font-size:\s*min\(clamp\(2\.6rem,\s*5vw,\s*4\.6rem\),\s*calc\(10vw\s*\+\s*0\.6rem\)\)/)
})

test('F2: the browser spec has a phase that measures cut-off text, the keyboard path and the catalog without script', () => {
  const spec = readFileSync(new URL('dx-2-browser.js', import.meta.url), 'utf8')
  const phase = spec.slice(spec.indexOf('async f2()'), spec.indexOf('async checks()'))
  assert.ok(phase.length > 500)
  for (const part of ['text cut off at the edge', 'a word breaks inside itself', 'text200', 'keyboard', 'javaScriptEnabled:false']) assert.ok(phase.includes(part), part)
  assert.doesNotMatch(phase, /https?:\/\/(?!127\.0\.0\.1)/)
})
