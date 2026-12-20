// C2-U1: the strict SetupView decoder and the server-rendered checklist, against docs/handoffs/C2-SETUP.json.
// Needs the installed storefront dependencies; no backend, database or network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const fixtures = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-SETUP.json', import.meta.url), 'utf8'))
const errors = ['unauthorized', 'serviceFailure']
const assigned = Object.entries(fixtures).filter(([, body]) => body.status === 'assigned')

function compile(file, stubs) {
  const source = readFileSync(new URL('src/app/(merchant)/onboarding/' + file, storefront), 'utf8')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
    assert.ok(id in stubs, 'unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  return loaded.exports
}
const decoder = () => compile('setup-view.ts', {})
const panel = () => compile('setup-panel.tsx', {
  'react/jsx-runtime': load('react/jsx-runtime'),
  'next/link': { __esModule: true, default: ({ prefetch: _, ...props }) => h('a', props) },
  '../../store/pending-button': { __esModule: true, default: ({ children, pending: _, ...props }) => h('button', { type: 'submit', ...props }, children) },
  './setup-view': decoder(),
}).default

test('every contract body decodes, and error bodies do not', () => {
  const { parseSetupView } = decoder()
  assert.equal(Object.keys(fixtures).length, 22)
  for (const [name, body] of Object.entries(fixtures)) {
    assert.deepEqual(parseSetupView(structuredClone(body)), errors.includes(name) ? null : body, name)
  }
})

test('anything outside the contract decodes to null', () => {
  const { parseSetupView } = decoder()
  const base = fixtures.catalogConfigured
  const change = edit => { const copy = structuredClone(base); edit(copy); return copy }
  const step = (view, id) => view.steps.find(item => item.id === id)
  const set = (view, id, state, reason) => Object.assign(step(view, id), { state, reason })
  const bad = {
    'null': null, 'array': [], 'string': 'assigned', 'empty object': {},
    'version 2': change(v => v.version = 2), 'string version': change(v => v.version = '1'),
    'unknown status': change(v => v.status = 'ready'),
    'extra key': change(v => v.storeName = 'x'), 'own __proto__ key': JSON.parse('{"version":1,"status":"waiting","__proto__":{}}'),
    'waiting with counts': { version: 1, status: 'waiting', counts: base.counts },
    'negative revision': change(v => v.revision = -1), 'fractional count': change(v => v.counts.drafts = 1.5),
    'extra count': change(v => v.counts.total = 2), 'published revision': change(v => v.publishedRevision = 1),
    'visible': change(v => v.visibility = 'public'), 'can publish': change(v => v.canPublish = true),
    'eight steps': change(v => v.steps.pop()), 'reordered steps': change(v => v.steps.reverse()),
    'extra step key': change(v => v.steps[0].detail = 'x'),
    'done with reason': change(v => step(v, 'identity').reason = 'NAME_REQUIRED'),
    'blocked without reason': change(v => set(v, 'identity', 'blocked', null)),
    'reason from another step': change(v => set(v, 'identity', 'blocked', 'STOCK_NONE')),
    'policy done': change(v => set(v, 'policy', 'done', null)),
    'preview blocked': change(v => set(v, 'preview', 'blocked', 'PREVIEW_UNAVAILABLE')),
    'unverified shipping marked blocked': change(v => set(v, 'shipping', 'blocked', 'SHIPPING_UNVERIFIED')),
    'no products but product done': change(v => Object.assign(v.counts, { drafts: 0, published: 0 })),
    'price done without a published product': change(v => v.counts.published = 0),
    'stock done without an eligible variant': change(v => v.counts.eligibleVariants = 0),
    'eligible variant without stock done': change(v => { set(v, 'stock', 'blocked', 'STOCK_NONE'); set(v, 'shipping', 'blocked', 'STOCK_REQUIRED') }),
    'shipping done without stock': change(v => { set(v, 'stock', 'blocked', 'STOCK_NONE'); v.counts.eligibleVariants = 0 }),
    'blocked region with priced variant': change(v => set(v, 'region', 'blocked', 'REGION_NOT_PH_USD')),
    'price waits on a done step': change(v => { set(v, 'price', 'blocked', 'PRODUCT_REQUIRED'); set(v, 'stock', 'blocked', 'PRICE_REQUIRED'); set(v, 'shipping', 'blocked', 'STOCK_REQUIRED'); v.counts.eligibleVariants = 0 }),
    'missing price without a published product': change(v => { v.counts.published = 0; v.counts.eligibleVariants = 0; set(v, 'price', 'blocked', 'PRICE_MISSING_USD'); set(v, 'stock', 'blocked', 'PRICE_REQUIRED'); set(v, 'shipping', 'blocked', 'STOCK_REQUIRED') }),
  }
  for (const [name, value] of Object.entries(bad)) assert.equal(parseSetupView(value), null, name)
})

test('totals stay inside the contract limits', () => {
  const { parseSetupView } = decoder()
  const totals = (drafts, published, eligibleVariants) =>
    ({ ...structuredClone(fixtures.catalogConfigured), counts: { drafts, published, eligibleVariants } })
  for (const counts of [[199, 1, 1000], [0, 200, 1]]) assert.ok(parseSetupView(totals(...counts)), counts.join('/'))
  for (const counts of [[200, 1, 1], [0, 201, 1], [1, 1, 1001]]) assert.equal(parseSetupView(totals(...counts)), null, counts.join('/'))
})

test('a published product with no published variant may report DRAFT_ONLY', () => {
  const view = structuredClone(fixtures.draft)
  Object.assign(view.counts, { drafts: 0, published: 1 })
  assert.equal(view.steps[3].reason, 'DRAFT_ONLY')
  assert.ok(decoder().parseSetupView(view))
})

const titles = ['Shop name', 'Selling region', 'Products', 'USD price', 'Stock', 'Delivery settings', 'Policies', 'Preview', 'Publishing']
const origin = 'https://admin.example.test'
const none = 'No shop tasks for you right now'
// What the next-step card must say, and the single action it may offer.
const next = {
  empty: ['Name your shop', '/onboarding?edit=1'],
  draft: ['There are no published variants', null],
  phpOnly: ['USD price', origin + '/app/products'],
  splitPriceStock: ['at a location linked to this shop', origin + '/app/inventory'],
  unverifiedShipping: [none, null],
  catalogConfigured: [none, null],
  operatorRegion: ['operator', null],
  sourceUnknown: ['operator', null],
  unmanaged: ['inventory tracking', origin + '/app/products'],
  backorder: ['backorder', origin + '/app/products'],
  noLocation: ['operator', null],
  noDelivery: ['operator', null],
  deliveryCurrency: ['operator', null],
  groupOnlyPrice: ['USD price', origin + '/app/products'],
  unlinkedStock: ['at a location linked to this shop', origin + '/app/inventory'],
  supplierMappingConflict: ['operator', null],
  conditionalDelivery: [none, null],
  missingLevel: ['at a location linked to this shop', origin + '/app/inventory'],
}
const links = html => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map(match => match[1])
const nextCard = html => html.match(/<section[^>]*aria-labelledby="setup-next"[\s\S]*?<\/section>/)?.[0]

test('each assigned body renders one next step, every check, and no internal code', () => {
  const SetupPanel = panel()
  assert.deepEqual(assigned.map(([name]) => name).sort(), Object.keys(next).sort())
  for (const [name, view] of assigned) {
    const html = renderToStaticMarkup(h(SetupPanel, { view, adminOrigin: origin }))
    const [copy, href] = next[name]
    const card = nextCard(html)
    assert.ok(card?.includes(copy), `${name}: next step should say "${copy}": ${card}`)
    assert.deepEqual(links(card), href ? [href] : [], name + ': next-step action')
    for (const title of titles) assert.equal(html.split(`>${title}</h3>`).length, 2, `${name}: ${title}`)
    assert.doesNotMatch(html, /\b[A-Z]{3,}_[A-Z_]+\b/, name + ': internal code shown')
    assert.doesNotMatch(html, /ready to sell|is live|mailto:/i, name)
    assert.ok(links(html).every(link => ['/onboarding?edit=1', origin + '/app/products', origin + '/app/inventory'].includes(link)), name)
    assert.match(html, /<form [^>]*action="\/onboarding"/, name + ': refresh')
    assert.doesNotMatch(html, /method="post"/i, name + ': the panel writes nothing')
  }
})

test('DRAFT_ONLY guidance assumes no saved draft, with or without a draft product', () => {
  const SetupPanel = panel()
  const sentence = 'There are no published variants to check for a USD price. Publishing a product can make it visible to buyers.'
  const published = structuredClone(fixtures.draft)
  Object.assign(published.counts, { drafts: 0, published: 1 })
  for (const [name, view] of [['draft only', fixtures.draft], ['published without variants', published]]) {
    const html = renderToStaticMarkup(h(SetupPanel, { view, adminOrigin: origin }))
    assert.ok(nextCard(html).includes(sentence), name + ': next step')
    assert.equal(html.split(sentence).length, 3, name + ': next step and price row')
    assert.doesNotMatch(html, /draft is saved/i, name)
    assert.deepEqual(links(nextCard(html)), [], name + ': no action')
  }
})

test('unresolved checks stay open; only completed ones sit in the disclosure', () => {
  const SetupPanel = panel()
  for (const [name, view] of assigned) {
    const html = renderToStaticMarkup(h(SetupPanel, { view, adminOrigin: origin }))
    const closed = html.match(/<details[\s\S]*?<\/details>/)?.[0] ?? ''
    const done = view.steps.filter(step => step.state === 'done').length
    assert.equal((closed.match(/<h3/g) ?? []).length, done, name)
  }
})

test('without a validated Admin origin there are no Admin links', () => {
  const SetupPanel = panel()
  for (const [name, view] of assigned) {
    const html = renderToStaticMarkup(h(SetupPanel, { view, adminOrigin: null }))
    assert.ok(links(html).every(link => link === '/onboarding?edit=1'), name)
    if (next[name][1]?.startsWith(origin)) assert.match(nextCard(html), /configure access to Admin/, name)
  }
})
