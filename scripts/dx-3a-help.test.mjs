// DX-3a: the Help Center on the site frame in palette B, and the landing FAQ that opens and closes with a short, motion-safe animation on native details.
// Compiles the real sources and renders static markup. Needs the installed storefront dependencies; no backend, database, provider or network.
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
const runtime = { 'react/jsx-runtime': load('react/jsx-runtime'), react: React, 'next/navigation': { notFound: () => { throw new Error('NOT_FOUND') } } }
const nextLink = { __esModule: true, default: ({ prefetch: _p, ...props }) => h('a', props) }
const entryGuard = { __esModule: true, publicEntryElsewhere: async () => null, merchantEntryElsewhere: async () => null }
const supplierGuest = { __esModule: true, activeSupplierBuyer: async () => null }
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
      // Guest entry: entry-guard reaches the real buyer-session (node:crypto), which the page loader does not provide. A guest has no active session.
      if (/(^|\/)entry-guard$/.test(id)) return entryGuard
      // Guest: the header and site frame ask for a supplier buyer through active-supplier, which reaches buyer-session (node:crypto). None here.
      if (/(^|\/)active-supplier$/.test(id)) return supplierGuest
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
const frame = { __esModule: true, default: props => h('div', { 'data-frame': props.kind }, props.children) }
const guideLoader = () => loader({
  'app/components/site-frame.tsx': frame,
  'app/(merchant)/session.ts': { readApplicant: async () => null },
  'app/offer.ts': { quoteActionEnabled: () => false },
})

// ---- Help Center ----
test('help: the layout puts every help page on the site frame', async () => {
  assert.ok(has('help/layout.tsx'), 'help/layout.tsx exists')
  const Layout = guideLoader()('app/help/layout.tsx').default
  const markup = renderToStaticMarkup(await Layout({ children: h('p', null, 'inside') }))
  assert.match(markup, /data-frame="site"/); assert.match(markup, /inside/)
})

test('help: the page uses the frame\'s header, main and footer, with the title in a band', async () => {
  const source = read('help/[[...topic]]/page.tsx')
  assert.doesNotMatch(source, /<header|<main|<footer|<Brand|<Appearance|Skip to article/, 'the page no longer builds its own header, main or footer')
  assert.match(source, /site\.band/); assert.match(source, /site\.wrap/)
  const Page = guideLoader()('app/help/[[...topic]]/page.tsx').default
  const markup = renderToStaticMarkup(await Page({ params: Promise.resolve({ topic: ['checkout'] }) }))
  assert.match(markup, /<h1[^>]*>Checkout and carts<\/h1>/)
  assert.equal((markup.match(/<h1\b/g) ?? []).length, 1)
  assert.equal((markup.match(/id="answer-\d"/g) ?? []).length, 3, 'three answers keep their anchors')
  assert.match(markup, /href="\/help\/shopping"[^>]*>(?:<small>.*?<\/small>)?Products and finishes/)
  assert.match(markup, /aria-current="page"[^>]*>Checkout and carts/)
  assert.match(markup, /href="#answer-1"/)
  await assert.rejects(Page({ params: Promise.resolve({ topic: ['nope'] }) }), /NOT_FOUND/)
})

test('help: the stylesheet is palette B only: role names, no colour, no serif, no gradient, no capital letters', () => {
  const css = stripComments(read('help/help.module.css'))
  assert.doesNotMatch(css, /--(?:ivory|muted-text|edge-line|brand-[a-z]+|font-brand|paper|text|sub|tint)\b/, 'an old or local token')
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|light-dark\(/i, 'a colour of its own')
  assert.doesNotMatch(css, /Georgia|serif\b|gradient|text-transform|color-scheme|prefers-color-scheme/i)
  assert.match(css, /var\(--accent\)/); assert.match(css, /var\(--wash-1\)/)
})

// ---- Landing FAQ ----
test('faq: it stays native details with no script, and animates only for people who allow motion', () => {
  assert.doesNotMatch(read('page.tsx'), /['"]use client['"]/)
  assert.match(read('page.tsx'), /<details key=/); assert.match(read('page.tsx'), /<summary>/)
  const css = stripComments(read('platform.module.css'))
  const blocks = [...css.matchAll(/@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/g)].map(match => match[1])
  const motion = blocks.join('\n'), outside = css.replace(/@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g, '')
  assert.match(motion, /::details-content/, 'the answer animates through ::details-content')
  assert.match(motion, /interpolate-size:\s*allow-keywords/)
  assert.match(motion, /::details-content[^{]*\{[^}]*transition:[^;}]*height[^;}]*opacity|::details-content[^{]*\{[^}]*transition:[^;}]*opacity[^;}]*height/)
  assert.match(motion, /content-visibility[^;}]*allow-discrete/)
  const times = [...motion.matchAll(/transition:[^;}]*/g)].flatMap(match => [...match[0].matchAll(/(\d+(?:\.\d+)?)(ms|s)\b/g)].map(t => t[2] === 's' ? t[1] * 1000 : +t[1]))
  assert.ok(times.length >= 2 && times.every(ms => ms > 0 && ms <= 250), 'every duration is at most 250ms: ' + times)
  assert.doesNotMatch(outside, /::details-content|transition\s*:|@keyframes|animation\s*:/, 'no motion outside the no-preference block')
})

// ---- Help wording: the wording sheet applies to the chapters too ----
test('help wording: no demo, simulated, fictional or Platform copy, test mode said the store\'s way, shoppers not buyers', () => {
  const { chapters } = loader()('app/help/chapters.ts')
  const copy = chapters.flatMap(chapter => [chapter.audience, chapter.title, chapter.intro, chapter.action, ...chapter.answers.flat()]).join('\n')
  const banned = /simulat|fictional|\bdemo\b|\bsynthetic\b|not (?:yet )?available|\bnot yet\b|coming soon|\bStudio\b|\bPlatform\b|\bbuyers?\b/i
  assert.deepEqual(copy.split('\n').filter(line => banned.test(line)), [])
  const stock = chapters.find(chapter => chapter.slug === 'stock-and-orders'), checkout = chapters.find(chapter => chapter.slug === 'checkout')
  assert.equal(stock.action, 'Browse the store')
  assert.match(stock.answers[2][1], /^A merchant records a shipment by hand, and it marks the order as shipped\. In test mode, orders placed in the store are tests: no payment is taken and nothing is delivered\.$/)
  assert.match(checkout.answers[2][1], /^Reviewing your cart does not create an order or arrange a delivery\. In test mode, orders placed in the store are tests: no payment is taken and nothing is delivered\.$/)
  assert.equal(checkout.answers[2][0], 'Will I be charged or receive a delivery?', 'the question public-copy.test.mjs looks for is kept')
  assert.deepEqual([...new Set(chapters.map(chapter => chapter.audience))], ['Merchants', 'Shoppers'])
})
