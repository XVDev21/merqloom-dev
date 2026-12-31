// DX-1: the landing page `/`, the start-selling pages `/start`, `/start/merchant`, `/start/supplier`, the shared site frame and the
// colour scope. Rendered as static markup from the real source files, with only the framework, the session and the offer stubbed.
// Needs the installed storefront dependencies; no backend, database, provider or network.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, normalize } from 'node:path'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const read = path => readFileSync(new URL('src/app/' + path, storefront), 'utf8')
const has = path => existsSync(new URL('src/app/' + path, storefront))
const examples = JSON.parse(readFileSync(new URL('../docs/handoffs/C3-PLATFORM.json', import.meta.url), 'utf8'))
const syntheticOffer = examples.offer

// ---- A small module loader: compiles the real source files and resolves relative imports; everything else must be stubbed. ----
const styleStub = { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
const runtime = { 'react/jsx-runtime': load('react/jsx-runtime'), react: React }
const nextLink = { __esModule: true, default: ({ prefetch: _p, ...props }) => h('a', props) }
const nextImage = { __esModule: true, default: ({ priority: _p, ...props }) => h('img', props) }
const plain = name => ({ __esModule: true, default: props => h('div', { 'data-stub': name }, props.children), [name]: props => h('div', { 'data-stub': name }) })
const entryGuard = { __esModule: true, publicEntryElsewhere: async () => null, merchantEntryElsewhere: async () => null }
const supplierGuest = { __esModule: true, activeSupplierBuyer: async () => null }
const pending = { __esModule: true, default: () => h('span', { role: 'status' }) }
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
      // Guest entry: entry-guard reaches the real buyer-session (node:crypto), which the page loader does not provide. A guest has no active session.
      if (/(^|\/)entry-guard$/.test(id)) return entryGuard
      // Guest: the header and site frame ask for a supplier buyer through active-supplier, which reaches buyer-session (node:crypto). None here.
      if (/(^|\/)active-supplier$/.test(id)) return supplierGuest
      if (id in runtime) return runtime[id]
      if (id === 'next/link') return nextLink
      if (id === 'next/image') return nextImage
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
function pages({ signedIn = false, offer = null, enabled = offer !== null } = {}) {
  return loader({
    'app/(merchant)/session.ts': { readApplicant: async () => signedIn ? { id: 'a' } : null },
    'app/offer.ts': { platformOffer: () => offer, quoteActionEnabled: () => enabled },
    // SESSION-CHROME: these pages are read with no shopper signed in; scripts/session-chrome.test.mjs covers the other case.
    'app/store/account/identity.ts': { shopperEmail: async () => null },
    'app/components/account-menu.tsx': plain('account-menu'),
    'app/store/navigation-pending.tsx': pending,
    'app/components/appearance.tsx': plain('Appearance'),
  })
}
const routes = { landing: 'app/page.tsx', start: 'app/start/page.tsx', merchant: 'app/start/merchant/page.tsx', supplier: 'app/start/supplier/page.tsx' }
// Every one of these pages returns the site frame, which is async, so it is awaited before the static render.
const render = async (route, options) => {
  const frame = await pages(options)(routes[route]).default()
  return renderToStaticMarkup(await frame.type(frame.props))
}
const optionSets = [{}, { signedIn: true }, { offer: syntheticOffer }, { offer: syntheticOffer, signedIn: true }]

const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/’/g, "'").replace(/\s+/g, ' ').trim()
const anchors = markup => [...markup.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(match => ({ href: match[1], label: text(match[2]), tag: match[0] }))
const primaries = markup => anchors(markup).filter(a => /class="[^"]*\bbutton\b/.test(a.tag))
const label = a => a.label.replace(/\s*→$/, '')
const section = (markup, id) => (markup.match(new RegExp(`<section[^>]*id="${id}"[\\s\\S]*?</section>`)) ?? [''])[0]

// ---- Colour: one scope, the switch works ----
const cssFiles = ['components/site.module.css', 'components/palette.module.css', 'components/illustrations/illustrations.module.css', 'platform.module.css', 'start/start.module.css']
const hex = value => { const n = parseInt(value.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255] }
const lum = value => { const [r, g, b] = hex(value).map(c => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4 }); return .2126 * r + .7152 * g + .0722 * b }
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05) }
const token = (css, name) => { const m = css.match(new RegExp(`--${name}:\\s*light-dark\\(\\s*(#[0-9a-f]{6})\\s*,\\s*(#[0-9a-f]{6})\\s*\\)`, 'i')); assert.ok(m, `--${name} is a light-dark() pair`); return { light: m[1].toLowerCase(), dark: m[2].toLowerCase() } }

test('colour: no stylesheet of these pages sets color-scheme or follows the system, so the Light and Dark switch reaches them', () => {
  for (const file of cssFiles) {
    assert.ok(has(file), file + ' exists')
    const css = read(file)
    assert.doesNotMatch(css, /color-scheme/, file + ' must not set color-scheme')
    assert.doesNotMatch(css, /prefers-color-scheme/, file + ' must not read the system scheme')
  }
  const globals = read('globals.css')
  assert.match(globals, /:root\s*\{[^}]*color-scheme:\s*light dark/)
  assert.match(globals, /:root\[data-appearance="dark"\]\s*\{\s*color-scheme:\s*dark/)
  assert.match(globals, /:root\[data-appearance="light"\]\s*\{\s*color-scheme:\s*light/)
})

test('colour: palette B (deep teal and pale citron) is defined once, as light-dark pairs, and reads from the appearance', () => {
  const css = read('components/palette.module.css')
  const want = { canvas: ['#fbfaf5', '#0d1917'], surface: ['#eef1e1', '#142623'], ink: ['#14221f', '#eef4e6'], muted: ['#455652', '#b9c8c0'], edge: ['#6d7d75', '#7c978d'], accent: ['#0f4d46', '#dcf29a'], action: ['#0f4d46', '#dcf29a'], 'on-action': ['#f4faea', '#14221f'] }
  for (const [name, [light, dark]] of Object.entries(want)) assert.deepEqual(token(css, name), { light, dark }, name)
  for (const old of ['ivory', 'muted-text', 'edge-line', 'brand-mist']) assert.match(css, new RegExp(`--${old}:`), 'the shared Appearance control reads --' + old)
  assert.match(css, /^\.site\s*\{/m)
})

test('colour: text and control contrast holds in both appearances (computed from the tokens)', () => {
  const css = read('components/palette.module.css')
  const t = Object.fromEntries(['canvas', 'surface', 'ink', 'muted', 'edge', 'accent', 'action', 'on-action'].map(name => [name, token(css, name)]))
  for (const mode of ['light', 'dark']) {
    const c = name => t[name][mode]
    assert.ok(ratio(c('ink'), c('canvas')) >= 7, mode + ' ink on canvas')
    assert.ok(ratio(c('muted'), c('canvas')) >= 4.5, mode + ' muted on canvas')
    assert.ok(ratio(c('muted'), c('surface')) >= 4.5, mode + ' muted on surface')
    assert.ok(ratio(c('accent'), c('canvas')) >= 4.5, mode + ' accent text on canvas')
    assert.ok(ratio(c('on-action'), c('action')) >= 4.5, mode + ' button text on action')
    assert.ok(ratio(c('edge'), c('canvas')) >= 3, mode + ' control edge on canvas')
  }
  const heroMuted = css.match(/--hero-muted:\s*(#[0-9a-f]{6})/i)[1], heroInk = css.match(/--hero-ink:\s*(#[0-9a-f]{6})/i)[1]
  for (const stop of ['hero-stop-1', 'hero-stop-2', 'hero-stop-3']) for (const colour of Object.values(token(css, stop))) {
    assert.ok(ratio(heroMuted, colour) >= 4.5, 'hero muted text on ' + colour)
    assert.ok(ratio(heroInk, colour) >= 4.5, 'hero ink on ' + colour)
  }
  const heroAction = css.match(/--hero-action:\s*(#[0-9a-f]{6})/i)[1], heroOn = css.match(/--hero-on-action:\s*(#[0-9a-f]{6})/i)[1]
  assert.ok(ratio(heroOn, heroAction) >= 7, 'hero button text on its fill')
})

// ---- The landing page ----
test('landing: one h1, the sections in order, each named, one skip link and a main landmark', async () => {
  const markup = await render('landing')
  assert.equal((markup.match(/<h1\b/g) ?? []).length, 1)
  assert.equal(text(markup.match(/<h1\b[\s\S]*?<\/h1>/)[0]), 'Sell without holding stock.')
  const ids = [...markup.matchAll(/<section\b[^>]*id="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(ids, ['story', 'why', 'how-it-works', 'features', 'trust', 'questions', 'closing'])
  for (const id of ids) assert.match(markup, new RegExp(`<section[^>]*id="${id}"[^>]*aria-labelledby="${id}-title"`))
  for (const id of ids) assert.match(markup, new RegExp(`<h2[^>]*id="${id}-title"`))
  const positions = ['<h1', 'id="story-title"', 'id="why-title"', 'id="how-it-works-title"', 'id="features-title"', 'id="trust-title"', 'id="questions-title"', 'id="closing-title"', '<footer'].map(needle => markup.indexOf(needle))
  assert.deepEqual([...positions].sort((a, b) => a - b), positions)
  assert.ok(positions.every(position => position > -1))
  assert.match(markup, /<main\b[^>]*id="site-content"/)
  assert.match(markup, /href="#site-content"/)
  assert.equal((markup.match(/<header\b/g) ?? []).length, 1)
})

test('landing: with an offer, its terms get their own section, labelled, and only then', async () => {
  const none = await render('landing')
  assert.ok(!section(none, 'offer'))
  assert.doesNotMatch(text(none), /Example terms|within two business days|priced after a review|\$|USD|₱|per month|business days/i)
  const markup = await render('landing', { offer: syntheticOffer })
  const ids = [...markup.matchAll(/<section\b[^>]*id="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(ids, ['story', 'why', 'how-it-works', 'features', 'trust', 'offer', 'questions', 'closing'])
  const t = text(section(markup, 'offer'))
  for (const phrase of [syntheticOffer.label, ...syntheticOffer.includes, ...syntheticOffer.excludes, syntheticOffer.quoteBasis, syntheticOffer.replyWindow]) assert.ok(t.includes(phrase), phrase)
})

test('landing: one primary action, one label and one destination for each audience', async () => {
  const out = primaries(await render('landing'))
  assert.ok(out.length >= 2)
  assert.deepEqual([...new Set(out.map(label))], ['Start your shop'])
  assert.deepEqual([...new Set(out.map(a => a.href))], ['/sign-in?mode=create'])
  const back = primaries(await render('landing', { signedIn: true }))
  assert.deepEqual([...new Set(back.map(label))], ['Resume shop setup'])
  assert.deepEqual([...new Set(back.map(a => a.href))], ['/onboarding'])
  const quote = primaries(await render('landing', { offer: syntheticOffer }))
  assert.deepEqual([...new Set(quote.map(label))], ['Request a quote'])
  assert.deepEqual([...new Set(quote.map(a => a.href))], ['/sign-in?mode=create'])
  assert.match(text(await render('landing', { offer: syntheticOffer })), /You'll create a merchant account first\./)
  assert.deepEqual([...new Set(primaries(await render('landing', { offer: syntheticOffer, signedIn: true })).map(a => a.href))], ['/onboarding/quote'])
  assert.doesNotMatch(text(await render('landing')), /Request a quote|You'll create a merchant account first/)
  assert.deepEqual([...new Set(primaries(await render('landing', { enabled: true })).map(label))], ['Request a quote'])
})

test('landing: how it works is a real ordered list of the three steps, each with its drawing', async () => {
  const markup = await render('landing')
  const list = section(markup, 'how-it-works')
  assert.match(list, /<ol\b/)
  assert.deepEqual([...list.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/g)].map(match => text(match[1])), ['Tell us about your shop', 'An operator sets it up with you', 'Preview privately, then publish'])
  assert.equal((list.match(/<svg\b/g) ?? []).length, 3)
  assert.match(text(list), /Create a merchant account/)
  assert.match(text(section(await render('landing', { offer: syntheticOffer }), 'how-it-works')), /request a quote/i)
})

test('landing: the drawings are labelled images with their own title, no raster picture is used, and the page names no demo', async () => {
  for (const options of optionSets) {
    const markup = await render('landing', options)
    const svgs = markup.match(/<svg\b[\s\S]*?<\/svg>/g) ?? []
    assert.ok(svgs.length >= 5, 'hero, story, three reasons and three step glyphs')
    const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
    assert.equal(new Set(ids).size, ids.length, 'ids are unique')
    for (const svg of svgs.filter(item => /role="img"/.test(item))) {
      const [, labelled] = svg.match(/aria-labelledby="([^"]+)"/) ?? []
      assert.ok(labelled, 'a role="img" drawing is labelled')
      for (const id of labelled.split(' ')) assert.match(svg, new RegExp(`id="${id}"`))
      assert.match(svg, /<title\b/)
    }
    for (const svg of svgs.filter(item => !/role="img"/.test(item))) assert.match(svg, /aria-hidden="true"/, 'a decorative glyph is hidden from assistive technology')
    assert.doesNotMatch(markup, /<img\b|<figure\b|\/catalog\//)
  }
})

test('landing: destinations all resolve, nothing external, every anchor has its target', async () => {
  for (const route of Object.keys(routes)) for (const options of optionSets) {
    const markup = await render(route, options)
    const allowed = new Set(['/', '/sign-in', '/sign-in?mode=create', '/onboarding', '/store', '/store/cart', '/help', '/help/stock-and-orders', '/help/checkout', '/start', '/start/merchant', '/start/supplier'])
    if (options.offer && options.signedIn) allowed.add('/onboarding/quote')
    for (const { href } of anchors(markup)) {
      if (href.startsWith('#')) assert.match(markup, new RegExp(`id="${href.slice(1)}"`), route + ' ' + href)
      else assert.ok(allowed.has(href), route + ': unexpected destination ' + href)
    }
    assert.doesNotMatch(markup, /mailto:|tel:|https?:\/\//)
    assert.doesNotMatch(markup, /<form\b/)
  }
})

test('landing: the menu is the shared header disclosure, a side panel that works without script', async () => {
  const markup = await render('landing')
  assert.match(markup, /<details[^>]*name="header-utilities"/)
  assert.match(markup, /<summary[^>]*>Menu<\/summary>/)
  const source = read('components/site-menu.tsx')
  assert.match(source, /^"use client"|^'use client'/)
  assert.match(source, /Escape/)
  const nav = markup.match(/<nav[^>]*aria-label="Mobile"[\s\S]*?<\/nav>/)[0]
  for (const [href, name] of [['/', 'Home'], ['#how-it-works', 'How it works'], ['#features', 'Features'], ['#questions', 'Questions'], ['/start', 'Start selling'], ['/sign-in', 'Merchant sign-in'], ['/store', 'Explore the store']]) assert.match(nav, new RegExp(`href="${href}"[^>]*>(?:[\\s\\S]*?)${name}`), name)
})

test('landing: the footer carries the start-selling column and a way back to the top', async () => {
  const markup = await render('landing')
  const footer = markup.match(/<footer[\s\S]*<\/footer>/)[0]
  const links = anchors(footer).map(a => a.href)
  for (const href of ['/start', '/start/merchant', '/start/supplier', '/store', '/store/cart', '/help', '/help/stock-and-orders', '/help/checkout', '#site-top']) assert.ok(links.includes(href), href)
  assert.match(markup, /id="site-top"/)
})

test('landing: questions are native disclosures and the answers describe how Merqloom works', async () => {
  const faq = section(await render('landing'), 'questions')
  assert.equal((faq.match(/<details\b/g) ?? []).length, 5)
  assert.match(text(faq), /Who ships an order\?/)
  assert.match(text(faq), /Do I need to hold stock\?/)
  assert.equal((section(await render('landing', { offer: syntheticOffer }), 'questions').match(/<details\b/g) ?? []).length, 6)
})

// ---- The start-selling pages ----
test('start: three pages, each with one h1, the shared header and footer, and a labelled main', async () => {
  for (const route of ['start', 'merchant', 'supplier']) for (const options of [{}, { signedIn: true }]) {
    const markup = await render(route, options)
    assert.equal((markup.match(/<h1\b/g) ?? []).length, 1, route)
    assert.match(markup, /<main\b[^>]*id="site-content"/)
    assert.match(markup, /<header\b/); assert.match(markup, /<footer\b/)
    for (const id of [...markup.matchAll(/<section\b[^>]*id="([^"]+)"/g)].map(match => match[1])) assert.match(markup, new RegExp(`<section[^>]*id="${id}"[^>]*aria-labelledby="${id}-title"`), route + ' ' + id)
  }
  assert.equal(text((await render('start')).match(/<h1\b[\s\S]*?<\/h1>/)[0]), 'How selling without stock works.')
  assert.equal(text((await render('merchant')).match(/<h1\b[\s\S]*?<\/h1>/)[0]), 'Open your shop with an operator’s help.'.replace('’', "'"))
  assert.equal(text((await render('supplier')).match(/<h1\b[\s\S]*?<\/h1>/)[0]), 'Supply the shops that sell without stock.')
})

test('start: how it works leads to the two audiences and says the model in four steps', async () => {
  const markup = await render('start')
  assert.deepEqual([...new Set(anchors(markup).filter(a => /\bbutton\b/.test(a.tag)).map(a => a.href))].sort(), ['/start/merchant', '/start/supplier'])
  const model = section(markup, 'model')
  assert.match(model, /<ol\b/)
  assert.deepEqual([...model.matchAll(/<h3\b[^>]*>([\s\S]*?)<\/h3>/g)].map(match => text(match[1])), ['You run the shop', 'Suppliers hold the stock', 'Merqloom routes the order', 'You see everything in one place'])
})

test('start: become a merchant uses the one action and destination of the landing page', async () => {
  assert.deepEqual([...new Set(primaries(await render('merchant')).map(label))], ['Start your shop'])
  assert.deepEqual([...new Set(primaries(await render('merchant')).map(a => a.href))], ['/sign-in?mode=create'])
  assert.deepEqual([...new Set(primaries(await render('merchant', { signedIn: true })).map(a => a.href))], ['/onboarding'])
  assert.deepEqual([...new Set(primaries(await render('merchant', { offer: syntheticOffer })).map(label))], ['Request a quote'])
  assert.match(text(section(await render('merchant', { offer: syntheticOffer }), 'offer')), /Example terms for testing only/)
  assert.ok(!section(await render('merchant'), 'offer'))
})

test('start: become a supplier names what a supplier provides and links nowhere that does not exist', async () => {
  const markup = await render('supplier')
  const t = text(markup)
  for (const phrase of [/stock records/i, /prices/i, /ship from|ships? from/i]) assert.match(t, phrase)
  assert.ok(!anchors(markup).some(a => a.href.includes('/apply')), 'the application form belongs to DX-P and is linked when it exists')
  assert.doesNotMatch(t, /apply|application|waitlist|sign up as a supplier/i)
})

// ---- Wording, claims and motion ----
const banned = /\bdemo\b|fictional|simulat|\bsample\b|synthetic|not (?:yet )?available|coming soon|\bnot yet\b|\bsoon\b|testimonial|\bratings?\b|\bstars?\b|\bPHP\b|[$₱]|\d+\+? (?:merchants|shops|customers|stores|suppliers|buyers)|\binstant|\bimmediately|\bhurry|\blimited time|\bonly \d+ left|Studio/i
test('wording: no demo, fictional, simulated, future-only, testimonial, count, price or urgency wording on any of these pages', async () => {
  for (const route of Object.keys(routes)) for (const options of optionSets) {
    const body = (await render(route, options)).replace(/<section[^>]*id="offer"[\s\S]*?<\/section>/, '')
    assert.doesNotMatch(text(body.replace(/<span [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '')), banned, route)
  }
  for (const file of ['page.tsx', 'start/page.tsx', 'start/merchant/page.tsx', 'start/supplier/page.tsx']) assert.doesNotMatch(read(file).replace(/\/\/.*$/gm, ''), /demo store|fictional|not available yet|simulate/i, file)
})

test('wording: the page titles and descriptions carry the new promise', async () => {
  const meta = pages()
  assert.equal(meta(routes.landing).metadata.title, 'Merqloom | Sell without holding stock')
  assert.match(meta(routes.landing).metadata.description, /Your supplier holds the stock/)
  for (const route of ['start', 'merchant', 'supplier']) { const m = meta(routes[route]).metadata; assert.ok(m.title.startsWith('Merqloom | ') && m.description.length > 40, route) }
  assert.doesNotMatch(JSON.stringify(meta(routes.landing).metadata), banned)
})

test('motion: every animation is inside a no-preference block, so the default and reduced-motion states are the still drawing', () => {
  for (const file of cssFiles) {
    const css = read(file)
    const outside = css.replace(/@media\s*\(prefers-reduced-motion:\s*no-preference\)(?:\s*and\s*\([^)]*\))?\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, '')
    assert.doesNotMatch(outside, /animation(?:-name)?\s*:|animation-timeline/, file + ' animates outside a no-preference block')
    assert.doesNotMatch(outside, /@keyframes/, file + ' defines keyframes outside a no-preference block')
  }
  const base = read('components/illustrations/illustrations.module.css').replace(/@media[\s\S]*$/, '')
  assert.match(base, /\.travel\s*\{[^}]*offset-distance:\s*50%/, 'the order card rests at Merqloom')
  assert.match(base, /\.carry\s*\{[^}]*translateX\(var\(--shift\)\)/, 'the tags rest on the supplier shelves')
  assert.match(base, /\.sign\s*\{[^}]*opacity:\s*1/, 'the sign rests lit')
  assert.match(base, /\.tick\s*\{[^}]*stroke-dashoffset:\s*0/, 'every tick rests drawn')
  assert.match(read('components/site.module.css'), /:focus-visible/)
  assert.match(read('components/site.module.css'), /min-height:\s*4[4-9]px/)
})

test('motion: loops are slow and calm, never faster than the hero and story drawings of the brief', () => {
  const css = read('components/illustrations/illustrations.module.css')
  for (const [, seconds] of css.matchAll(/animation:[^;]*?\b(\d+(?:\.\d+)?)s\b[^;]*infinite/g)) assert.ok(Number(seconds) >= 6, 'a loop of ' + seconds + 's is too fast')
})

// ---- Deleted files and the structure ----
test('structure: the old studio files and the old platform menu are gone, and nothing imports them', () => {
  for (const file of ['components/studio-menu.tsx', 'studio.module.css', 'components/platform-menu.tsx']) assert.ok(!has(file), file + ' is deleted')
  for (const file of ['page.tsx', 'start/page.tsx', 'start/merchant/page.tsx', 'start/supplier/page.tsx', 'components/site-header.tsx', 'components/site-footer.tsx', 'components/site-menu.tsx']) {
    assert.ok(has(file), file + ' exists')
    assert.doesNotMatch(read(file), /studio\.module|studio-menu|platform-menu/, file)
  }
})

// ---- The claims register: every visible sentence has a DX entry, every entry is on a page ----
const leaf = /<(h1|h2|h3|p|li|summary|a|label|small|button|title|desc|text)\b[^>]*>((?:(?!<(?:h1|h2|h3|p|li|summary|a|label|small|button|title|desc|text)\b)[\s\S])*?)<\/\1>/g
const units = markup => [...markup.replace(/<span [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '').matchAll(leaf)].map(match => text(match[2])).filter(Boolean)
const registered = () => {
  const doc = readFileSync(new URL('../docs/conversion/CLAIMS_REGISTER.md', import.meta.url), 'utf8')
  const part = doc.split(/^## /m).find(item => item.startsWith('DX-1 Landing and start-selling pages')) ?? ''
  return part.split('\n').filter(line => /^\| DX1-\d{3} \|/.test(line)).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
}
async function shown() {
  const found = new Set(['Loading the store…'])
  for (const route of Object.keys(routes)) for (const options of optionSets) units(await render(route, options)).forEach(unit => found.add(unit))
  return [...found].sort()
}
test('claims: the DX-1 section has an entry for every visible sentence, and no entry that is on no page', async () => {
  const rows = registered()
  assert.ok(rows.length > 60, 'the DX-1 section lists the claims')
  const ids = rows.map(row => row[0])
  assert.equal(new Set(ids).size, ids.length, 'ids are unique')
  const entries = rows.map(row => row[1].replace(/’/g, "'"))
  const visible = (await shown()).map(unit => unit.replace(/’/g, "'"))
  assert.deepEqual(visible.filter(unit => !entries.includes(unit)), [], 'rendered but not registered')
  assert.deepEqual(entries.filter(entry => !visible.includes(entry)), [], 'registered but never rendered')
  for (const row of rows) assert.ok(row[2] && row[3] && row[3].length > 12, row[0] + ' names its surface and evidence')
  for (const claim of ['C1', 'C4']) assert.ok(rows.some(row => row[3].includes(claim + ' ')), claim + ' is traced')
})
