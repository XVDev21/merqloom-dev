// DX-3b: the merchant workspace and onboarding in palette B on one console frame: the layout takes the shared site palette scope, the six reserved stylesheets use role names, system type and reduced motion, and the
// workspace keeps its rail, sign-out and every existing action. Compiles the real sources and renders static markup. Needs the installed storefront dependencies; no backend, database, provider or network.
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
const dir = '(merchant)/'
const sheets = ['merchant.module.css', 'onboarding/setup-panel.module.css', 'onboarding/product-guide.module.css', 'onboarding/presentation/presentation-form.module.css',
  'onboarding/publish/publish-review.module.css', 'onboarding/quote/quote.module.css']
const css = name => stripComments(read(dir + name))
const oldNames = /--(?:ivory|muted-text|edge-line|brand-[a-z]+|font-brand|radius-control|radius-frame|motion-quick|motion-ease|paper|text|sub|tint)\b/

const layout = () => loader({
  'app/components/brand.tsx': plain('brand'), 'app/components/appearance.tsx': { __esModule: true, Appearance: () => h('div', { 'data-stub': 'appearance' }) },
})('app/(merchant)/layout.tsx').default

test('layout: the console takes the shared site palette scope, not the sage palette, and keeps its header', () => {
  const source = read(dir + 'layout.tsx')
  assert.doesNotMatch(source, /shop-palette|palette\.sage/, 'the sage palette is gone from the console')
  assert.match(source, /components\/palette\.module\.css/)
  const markup = renderToStaticMarkup(h(layout(), null, h('p', null, 'inside')))
  assert.match(markup, /class="site merchant"/); assert.doesNotMatch(markup, /sage/)
  assert.match(markup, /aria-label="Merqloom Platform"/); assert.match(markup, /Merchant console/)
  assert.match(markup, /data-stub="appearance"/); assert.match(markup, /<main[^>]*>.*inside/)
})

test('styles: every merchant stylesheet uses palette B role names only', () => {
  for (const name of sheets) {
    const sheet = css(name)
    assert.doesNotMatch(sheet, oldNames, name + ': an old or local token')
    assert.doesNotMatch(sheet, /#[0-9a-f]{3,8}\b|light-dark\(|rgba?\(|hsla?\(|gradient|box-shadow/i, name + ': a colour, gradient or shadow of its own')
  }
  const all = sheets.map(css).join('\n')
  for (const role of ['--canvas', '--surface', '--wash-1', '--ink', '--muted', '--line', '--edge', '--accent', '--action', '--on-action', '--danger', '--alert-surface', '--focus-color'])
    assert.ok(all.includes(`var(${role})`), role + ' is used')
})

test('buttons: the side padding gives way on a narrow screen, so a label stays whole at 200% text', () => {
  const sheet = css('merchant.module.css')
  assert.match(sheet, /\.merchant button \{[^}]*padding:[^;}]*min\(1\.25rem,\s*4vw\)/)
  assert.match(sheet, /\.panel button, \.panel \.primary \{[^}]*padding:[^;}]*min\(1\.25rem,\s*4vw\)/)
})

test('type: no serif and no global h1 leak: every heading and figure names the shared font', () => {
  for (const name of sheets) assert.doesNotMatch(css(name), /Georgia|serif\b/, name + ': a serif face')
  assert.match(css('merchant.module.css'), /\.merchant h1 \{[^}]*font:[^;}]*var\(--font\)/)
  assert.match(css('merchant.module.css'), /\.panel h1 \{[^}]*min\(clamp\([^}]*13vw\)/, 'the panel title is capped so a long word stays whole at 200% text')
  assert.match(css('onboarding/setup-panel.module.css'), /\.setup h2 \{[^}]*var\(--font\)/)
  assert.match(css('onboarding/setup-panel.module.css'), /\.counts dd \{[^}]*var\(--font\)/)
  assert.match(css('onboarding/quote/quote.module.css'), /\.quote h2 \{[^}]*var\(--font\)/)
  assert.match(css('onboarding/publish/publish-review.module.css'), /\.review h2 \{[^}]*var\(--font\)/, 'the publish headings do not take the global serif h2')
})

test('controls: pill buttons, visible focus from the palette, 44px targets', () => {
  assert.match(css('merchant.module.css'), /\.panel button, \.panel \.primary \{[^}]*var\(--radius-pill\)/)
  assert.match(css('onboarding/setup-panel.module.css'), /\.setup \.action \{[^}]*var\(--radius-pill\)/)
  for (const name of ['onboarding/presentation/presentation-form.module.css', 'onboarding/publish/publish-review.module.css', 'onboarding/quote/quote.module.css'])
    assert.match(css(name), /\.primary\.primary[^}]*var\(--radius-pill\)/, name)
  for (const name of sheets.filter(name => !name.includes('product-guide'))) {
    const sheet = css(name)
    assert.doesNotMatch(sheet, /outline:\s*3px solid var\(--action\)/, name + ': focus uses the focus role')
    if (/:focus-visible/.test(sheet)) assert.match(sheet, /outline:\s*3px solid var\(--focus-color\)/, name)
  }
  assert.match(css('merchant.module.css'), /min-height:\s*4[4-9]px|min-height:\s*5\dpx/)
})

test('motion: every transition or animation is inside a no-preference block', () => {
  for (const name of sheets) {
    const sheet = css(name)
    const outside = sheet.replace(/@media \(prefers-reduced-motion: no-preference\) \{(?:[^{}]|\{[^{}]*\})*\}/g, '')
    assert.doesNotMatch(outside, /transition\s*:|animation\s*:|@keyframes/, name + ': motion outside the no-preference block')
  }
})
