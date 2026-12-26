// DX-3c: the private merchant preview in palette B: the layout takes the shared site palette scope and keeps its toolbar, the two reserved sheets use role names,
// system type and no motion outside reduced-motion rules, and the catalog still says exactly what it said (empty reasons, caps, stock, USD, no buying). Compiles the real sources and renders static markup.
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
const dir = '(preview)/'
const sheets = ['preview-shell.module.css', 'onboarding/preview/preview.module.css']
const css = name => stripComments(read(dir + name))
const oldNames = /--(?:ivory|muted-text|edge-line|brand-[a-z]+|font-brand|radius-control|radius-frame|motion-quick|motion-ease|paper|text|sub|tint)\b/

test('layout: the shared site palette scope, the same toolbar and no other shell', () => {
  const layout = read(dir + 'layout.tsx')
  assert.match(layout, /from '\.\.\/components\/palette\.module\.css'/, 'the shared palette sheet')
  assert.doesNotMatch(layout, /shop-palette/, 'not the older shop palette')
  assert.match(layout, /className=\{`\$\{palette\.site\} \$\{styles\.shell\}`\}/)
  for (const copy of ['Private preview', 'Edit presentation', 'Back to setup', '/onboarding/presentation', 'href="/onboarding"', '<Appearance />', 'signOutApplicant', 'Sign out'])
    assert.ok(layout.includes(copy), 'toolbar keeps: ' + copy)
  assert.doesNotMatch(layout, /\/admin|href="\/(?!onboarding)/, 'no Admin or other links')
  assert.match(layout, /robots:\{index:false,follow:false\}/)
})

test('styles: role names only, no hex, gradient, shadow or old brand token', () => {
  for (const name of sheets) {
    const sheet = css(name)
    assert.doesNotMatch(sheet, oldNames, name + ': an old token name')
    assert.doesNotMatch(sheet, /#[0-9a-f]{3,8}\b|gradient\(|box-shadow|rgba?\(/i, name + ': a literal colour, gradient or shadow')
  }
  const all = sheets.map(css).join('\n')
  for (const role of ['--canvas', '--surface', '--wash-1', '--ink', '--muted', '--line', '--accent', '--focus-color'])
    assert.ok(all.includes(`var(${role})`), role + ' is used')
})

test('type: no serif; every heading and the toolbar name the shared font; the shop name is capped so a long word stays whole', () => {
  for (const name of sheets) assert.doesNotMatch(css(name), /Georgia|serif\b|--font-brand/, name + ': a serif face or the old brand face')
  const catalog = css('onboarding/preview/preview.module.css')
  assert.match(catalog, /\.hero h1 \{[^}]*font:[^;}]*var\(--font\)/)
  assert.match(catalog, /\.hero h1 \{[^}]*min\(clamp\([^}]*13vw\)/, 'the shop name is capped at 13vw')
  assert.match(catalog, /\.preview h2 \{[^}]*var\(--font\)/)
  assert.match(catalog, /\.preview \{[^}]*var\(--font\)/)
  const shell = css('preview-shell.module.css')
  assert.match(shell, /\.toolbar, \.notice \{[^}]*var\(--font\)/)
  assert.match(shell, /h1\.notice, \.notice h1 \{[^}]*var\(--font\)/)
})

test('controls: 44px targets, the focus role; the placeholder and empty card use wash roles', () => {
  const shell = css('preview-shell.module.css')
  assert.match(shell, /\.toolbar a, \.toolbar button, \.notice a \{[^}]*min-height: ?44px/)
  assert.match(shell, /:focus-visible[^{]*\{[^}]*var\(--focus-color\)/)
  const catalog = css('onboarding/preview/preview.module.css')
  assert.match(catalog, /\.placeholder \{[^}]*var\(--wash-1\)/)
  assert.match(catalog, /\.empty \{[^}]*var\(--wash-1\)/)
  assert.match(catalog, /\.note \{[^}]*var\(--muted\)/)
})

test('globals: the global header and li rules (black rules, wide margins) do not leak into the preview', () => {
  const shell = css('preview-shell.module.css'), catalog = css('onboarding/preview/preview.module.css')
  assert.match(shell, /\.toolbar \{[^}]*margin-bottom: ?0/, 'the toolbar takes no global header margin')
  assert.match(shell, /\.content \{[^}]*max-width: ?none[^}]*padding: ?0/, 'the content takes no global main width or padding, so the notice spans like the toolbar and a narrow screen keeps its room')
  assert.match(catalog, /\.hero \{[^}]*border: ?0/, 'the hero takes no global header rule')
  assert.match(catalog, /\.hero \{[^}]*padding: ?0/)
  assert.match(catalog, /\.card \{[^}]*border: ?0/, 'a product card takes no global li rule')
  assert.match(catalog, /\.card \{[^}]*padding: ?0/)
  assert.match(catalog, /\.variants li \{[^}]*border-top: ?1px solid var\(--line\)/, 'variant rows are divided by the soft line role')
})

test('narrow screens: the empty card and the intro give their side padding way, so a word stays whole at 200% text', () => {
  const catalog = css('onboarding/preview/preview.module.css')
  assert.match(catalog, /\.empty \{[^}]*padding: ?clamp\(min\(1\.25rem, ?5vw\)/)
})

test('motion: nothing moves in the preview', () => {
  for (const name of sheets) assert.doesNotMatch(css(name), /transition|animation|@keyframes/, name + ': motion')
})

// ---- Behaviour that must not change: the catalog's words, caps, stock labels, USD amounts and absence of any buying control. ----
const { default: PreviewCatalog } = loader()('app/(preview)/onboarding/preview/preview-catalog.tsx')
const product = (title, total, shown, variants) => ({ title, total, shown, variants })
const render = (catalog, extra = {}) => text(renderToStaticMarkup(h(PreviewCatalog, { view: { name: 'Northlight Studio', tagline: 'Room to think', introduction: 'Desk essentials.\n\nMade for everyday use.',
  catalog: { eligibleProducts: 0, eligibleVariants: 0, shown: 0, firstStep: null, reason: null, products: [], ...catalog }, ...extra } })))

test('catalog: the saved words, the Philippine USD amount and the stock label are shown; nothing can be bought', () => {
  const html = renderToStaticMarkup(h(PreviewCatalog, { view: { name: 'Northlight Studio', tagline: 'Room to think', introduction: 'Desk essentials.\n\nMade for everyday use.',
    catalog: { eligibleProducts: 1, eligibleVariants: 2, shown: 1, firstStep: null, reason: null, products: [product('Desk Tray', 2, 2, [
      { title: 'Natural', currency: 'usd', amount: 12.34, available: true }, { title: 'Walnut', currency: 'usd', amount: 18.5, available: false }])] } } }))
  const shown = text(html)
  for (const copy of ['Northlight Studio', 'Room to think', 'Desk essentials.', 'Made for everyday use.', 'Buying is off in preview. Prices are shown in USD.', 'Desk Tray', 'Natural', 'Walnut', 'USD 12.34', 'USD 18.50', 'Available', 'Out of stock'])
    assert.ok(shown.includes(copy), 'shows: ' + copy)
  assert.doesNotMatch(html, /<button|<form|<input|href=|\/admin/, 'no control, link or Admin path in the catalog')
})

test('catalog: the empty state says the one unmet step in operator words and never publishes or links', () => {
  for (const [reason, words] of [['PRODUCT_REQUIRED', 'No product has been added to this shop yet.'], ['STOCK_NONE', 'has no available quantity'], [null, 'No product with a USD price and stock is ready to show yet.']]) {
    const shown = render({ reason })
    assert.ok(shown.includes('Nothing to preview yet'), 'empty title')
    assert.ok(shown.includes(words), 'reason: ' + reason)
    assert.doesNotMatch(shown, /publish/i, 'no instruction to publish')
  }
  assert.ok(render({ reason: 'PRODUCT_REQUIRED' }).includes('Back to setup has a request you can share with your operator.'))
  assert.ok(!render({ reason: 'STOCK_REQUIRED' }).includes('request you can share'), 'a waiting reason carries no request')
})

test('catalog: the caps are stated, and a name without a tagline or introduction shows only the name', () => {
  const capped = render({ eligibleProducts: 25, eligibleVariants: 29, shown: 24, products: [product('Wide Rack', 5, 3, [{ title: 'A', currency: 'usd', amount: 20, available: true }])] })
  assert.ok(capped.includes('Showing 24 of 25 products.') && capped.includes('Showing 3 of 5 options.'))
  const bare = render({}, { tagline: '', introduction: '' })
  assert.ok(bare.startsWith('Northlight Studio'))
  assert.ok(!bare.includes('Room to think'))
})

// ---- The harness: the plan names only phases the capture spec has and prepare steps the C2 preparation has. ----
test('plan: every phase has a capture plan, every prepare step exists, and the runner takes the plan without a copy of itself', async () => {
  const { default: plan } = await import('./dx-3c-runner.mjs')
  const spec = readFileSync(new URL('dx-3c-browser.js', import.meta.url), 'utf8')
  const prepare = readFileSync(new URL('merchant-setup-integration.test.mjs', import.meta.url), 'utf8')
  const worker = readFileSync(new URL('dx-3b-runner.mjs', import.meta.url), 'utf8')
  assert.equal(plan.spec, 'scripts/dx-3c-browser.js')
  assert.ok(plan.phases.length >= 15)
  for (const { name, steps = [] } of plan.phases) {
    assert.ok(spec.includes(`'${name}'`), 'the capture spec has a plan for ' + name)
    for (const [kind, arg] of steps) {
      if (kind === 'prep') assert.ok(prepare.includes(`'${arg}'`), 'the preparation knows ' + arg)
      else assert.equal(kind, 'start-storefront')
    }
  }
  for (const name of plan.base) assert.ok(prepare.includes(`'${name}'`), 'the preparation knows ' + name)
  assert.match(worker, /--plan/, 'the D3b runner takes a plan')
  assert.doesNotMatch(readFileSync(new URL('dx-3c-runner.mjs', import.meta.url), 'utf8'), /docker|createServer|mkdirSync/, 'no second stack harness here')
  assert.doesNotMatch(spec, /\/admin|api[_-]?key|secret|token/i, 'no Admin path or credential material in the capture spec')
})

test('capture spec: the theme options do not shadow a view\'s own options (mode, expect, status)', () => {
  const spec = readFileSync(new URL('dx-3c-browser.js', import.meta.url), 'utf8')
  assert.doesNotMatch(spec, /for \(const \[theme, options\] of themes\)/, 'the inner loop would hide the view options')
  assert.match(spec, /for \(const \[label, path, act, options = \{\}\] of list\)/)
  assert.match(spec, /open\(\{ width, \.\.\.themeOptions \}\)/)
})

test('capture spec: a deliberately unbreakable run is allowed to break, and the page still may not scroll sideways', () => {
  const spec = readFileSync(new URL('dx-3c-browser.js', import.meta.url), 'utf8')
  assert.match(spec, /match\[0\]\.length > 24\) continue/)
  assert.match(spec, /match\[0\]\.includes\('@'\)\) continue/, 'an address may wrap')
  assert.match(spec, /at 200% text scrolls \$\{wide\}px sideways/)
})
