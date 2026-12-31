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
    'app/store/store-band.tsx': plain('store-band'),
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
// The single narrow column could not shrink below its widest word and the block's own clipping hid the rest. The fix lets the column shrink,
// bounds the padding, and lets a word that cannot fit wrap as a last resort. The two headings keep their own sizes at every text size:
// enlarged text must enlarge them in full (WCAG 1.4.4), so no viewport-unit or other cap is allowed on them (R1 on #187).

// Evaluates a CSS length made of clamp(), min(), max(), calc() and rem/vw/px numbers, for a viewport width and a root font size in px.
function length(value, width, root) {
  const tokens = value.replace(/\s+/g, ' ').trim().match(/[a-z]+\(|[\d.]+(?:rem|vw|px)?|[()+*/,-]/g)
  let at = 0
  const unit = token => { const [, n, u] = token.match(/^([\d.]+)(rem|vw|px)?$/); return Number(n) * (u === 'rem' ? root : u === 'vw' ? width / 100 : 1) }
  const args = () => { const list = [sum()]; while (tokens[at] === ',') { at += 1; list.push(sum()) } at += 1; return list }
  const atom = () => {
    const token = tokens[at]; at += 1
    if (token === '(') { const inner = sum(); at += 1; return inner }
    if (token.endsWith('(')) {
      const list = args()
      if (token === 'clamp(') return Math.max(list[0], Math.min(list[1], list[2]))
      if (token === 'min(') return Math.min(...list)
      if (token === 'max(') return Math.max(...list)
      if (token === 'calc(') return list[0]
      throw new Error('unsupported function ' + token)
    }
    return unit(token)
  }
  const product = () => { let total = atom(); while (tokens[at] === '*' || tokens[at] === '/') { const op = tokens[at]; at += 1; const next = atom(); total = op === '*' ? total * next : total / next } return total }
  const sum = () => { let total = product(); while (tokens[at] === '+' || tokens[at] === '-') { const op = tokens[at]; at += 1; const next = product(); total = op === '+' ? total + next : total - next } return total }
  return sum()
}
const rule = (css, selector) => css.match(new RegExp(selector.replace(/[.>]/g, '\\$&').replace(/\s+/g, '\\s*') + '\\s*\\{([^}]*)\\}'))?.[1] ?? ''
const declared = (body, property) => body.match(new RegExp('(?:^|[;\\s])' + property + ':\\s*([^;]+)'))?.[1].trim() ?? ''

test('F2: the featured block and the catalog heading are measured: sizes at 100% are unchanged and enlarged text enlarges them in full', () => {
  const css = stripComments(read('store/store.module.css'))
  const h1 = declared(rule(css, '.store .catalogIntro h1'), 'font-size'), h2 = declared(rule(css, '.store .shopFeature h2'), 'font-size')
  assert.ok(h1 && h2, 'both heading sizes are declared')
  // The sizes the stylesheet always had: clamp(2.6rem, 5vw, 4.6rem) and clamp(2.4rem, 5vw, 4.8rem).
  const was = { h1:(w, r) => Math.min(Math.max(2.6 * r, w * 0.05), 4.6 * r), h2:(w, r) => Math.min(Math.max(2.4 * r, w * 0.05), 4.8 * r) }
  for (const width of [320, 390, 768, 1280, 1440]) for (const root of [16, 32]) {
    for (const [name, value] of [['h1', h1], ['h2', h2]]) {
      const got = length(value, width, root), want = was[name](width, root)
      assert.ok(Math.abs(got - want) < 0.01, `${name} at ${width}px with a ${root}px root is ${got.toFixed(1)}px, expected ${want.toFixed(1)}px`)
    }
  }
  // Doubling the text doubles both headings wherever the rem minimum rules (320, 390, 768).
  for (const width of [320, 390, 768]) for (const value of [h1, h2]) assert.ok(Math.abs(length(value, width, 32) / length(value, width, 16) - 2) < 0.02, `${width}px: double the text, double the heading`)
})

test('F2: the narrow featured block can shrink, bounds its padding and lets a word wrap as a last resort', () => {
  const css = stripComments(read('store/store.module.css'))
  const blocks = css.split(/@media\s*\(max-width:\s*650px\)/).slice(1).map(part => part.match(/^\s*\{([\s\S]*?)\n\}/)?.[1] ?? '')
  const narrow = blocks.map(block => block.match(/\.shopFeature\s*\{([^}]*)\}/)?.[1]).find(Boolean) ?? ''
  assert.match(narrow, /grid-template-columns:\s*minmax\(0,\s*1fr\)/, 'the narrow column may shrink')
  const text = rule(css, '.shopFeature > div')
  assert.match(text, /min-width:\s*0/)
  // break-word, not anywhere: anywhere also shrinks the minimum width of the action link, which then broke "Explore" inside itself at 320px.
  assert.match(text, /overflow-wrap:\s*break-word/)
  assert.doesNotMatch(text, /overflow-wrap:\s*anywhere/)
  assert.match(rule(css, '.store .catalogIntro h1'), /overflow-wrap:\s*break-word/, 'the catalog heading wraps a word that cannot fit instead of being clipped')
  // The padding keeps its size at 100% and stops growing with the text, so the column keeps room (320: 20px at 100%, at most 24px at 200%).
  const padding = declared(text, 'padding')
  for (const width of [320, 390, 768, 1280, 1440]) assert.ok(Math.abs(length(padding, width, 16) - Math.min(Math.max(20, width * 0.04), 64)) < 0.01, `padding at ${width}px with normal text is unchanged`)
  assert.ok(length(padding, 320, 32) <= 24.01, 'padding at 320px with 200% text leaves the column its room')
})

// F2 R2 (#187): at 768px with 200% text the three filter columns left the search column about 150px and its field ran under the collection select.
// The layout now follows the room the filters have, measured in rem so that larger text reflows earlier: three columns while they fit, two below 34rem
// (the layout a phone already has), one below 17rem. At normal text none of this changes anything above 650px, and the phone layout is the same.
test('F2 R2: the filters reflow by the room they have, in rem, and a field shrinks with its label', () => {
  const css = stripComments(read('store/store.module.css'))
  assert.match(rule(css, '.filterFields'), /container:\s*filters\s*\/\s*inline-size/, 'the filter area is a container')
  const queries = [...css.matchAll(/@container\s+filters\s*\(max-width:\s*([\d.]+)(\w+)\)\s*\{([\s\S]*?)\n\}/g)]
  assert.deepEqual(queries.map(query => query.slice(1, 3).join('')), ['34rem', '17rem'], 'the two steps are in rem, not px')
  assert.match(queries[0][3], /\.filters\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/, 'below 34rem two columns')
  assert.match(queries[0][3], /\.filters button,\s*\.filters a\s*\{[^}]*grid-column:\s*1\s*\/\s*-1/, 'Apply and the links take the full row')
  assert.match(queries[1][3], /\.filters\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)\s*;/, 'below 17rem one column')
  assert.match(rule(css, '.filters label'), /grid-template-columns:\s*minmax\(0,\s*1fr\)/, 'the field shrinks with its label instead of running under the next control')
  // The three-column layout and the phone layout themselves are untouched.
  assert.match(rule(css, '.filters'), /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(12rem,\s*\.45fr\)\s+auto/)
  assert.match(css, /@media\s*\(max-width:\s*650px\)\s*\{[\s\S]*?\.filters\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);\s*grid-auto-flow:\s*row;\s*gap:\s*\.7rem;\s*\}/)
})

test('F2: the browser spec has a phase that measures cut-off text, the keyboard path and the catalog without script', () => {
  const spec = readFileSync(new URL('dx-2-browser.js', import.meta.url), 'utf8')
  const phase = spec.slice(spec.indexOf('async f2()'), spec.indexOf('async checks()'))
  assert.ok(phase.length > 500)
  for (const part of ['text cut off at the edge', 'a word breaks inside itself', 'text200', 'keyboard', 'javaScriptEnabled:false', 'async f2filters()', 'Clear filters', 'Apply filters']) assert.ok(phase.includes(part), part)
  for (const part of ['overlaps control', 'overlaps label text', 'is covered at']) assert.ok(spec.includes(part), part)
  assert.doesNotMatch(spec, /querySelectorAll\('label'\)\]\.filter\(shown\)/, 'label text is measured even when the label cell has collapsed')
  assert.doesNotMatch(phase, /https?:\/\/(?!127\.0\.0\.1)/)
})
