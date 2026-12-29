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
    if (id.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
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
  './product-guide': compile('product-guide.tsx', { 'react/jsx-runtime': load('react/jsx-runtime') }),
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
const contract = readFileSync(new URL('../docs/handoffs/C2-PRODUCT.md', import.meta.url), 'utf8')
const requests = Object.fromEntries([...contract.matchAll(/^\| ([A-Z_]+) \| (.+) \|$/gm)].map(m => [m[1], m[2]]))
const renderedRequests = html => [...html.matchAll(/<p class="request">(.*?)<\/p>/g)].map(m => m[1])
const origin = 'https://admin.example.test'
const none = 'No shop tasks for you right now'
const next = {
  empty: 'Save your shop name to continue setup.',
  draft: 'There are no published variants',
  phpOnly: 'USD price', groupOnlyPrice: 'USD price',
  splitPriceStock: 'available stock', unlinkedStock: 'available stock', missingLevel: 'available stock',
  unverifiedShipping: none, catalogConfigured: none, conditionalDelivery: none,
  operatorRegion: 'Philippines', sourceUnknown: 'inventory', supplierMappingConflict: 'inventory',
  unmanaged: 'inventory tracking', backorder: 'backorder', noLocation: 'stock location',
  noDelivery: 'delivery option', deliveryCurrency: 'USD delivery price',
}
const links = html => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map(match => match[1])
const nextCard = html => html.match(/<section[^>]*aria-labelledby="setup-next"[\s\S]*?<\/section>/)?.[0]

test('each assigned body renders one next step, every check, and no internal code', () => {
  const SetupPanel = panel()
  assert.deepEqual(assigned.map(([name]) => name).sort(), Object.keys(next).sort())
  for (const [name, view] of assigned) {
    const html = renderToStaticMarkup(h(SetupPanel, { view, adminOrigin: origin }))
    const copy = next[name]
    const href = name === 'empty' ? '/onboarding?edit=1' : null
    const reason = view.steps.find(s => s.state === 'blocked')?.reason
    const expected = href || !reason ? [] : [requests[reason]]
    assert.deepEqual(renderedRequests(html), expected, name)
    const card = nextCard(html)
    assert.ok(card?.includes(copy), `${name}: next step should say "${copy}": ${card}`)
    assert.deepEqual(links(card), href ? [href] : [], name + ': next-step action')
    for (const title of titles) assert.equal(html.split(`>${title}</h3>`).length, 2, `${name}: ${title}`)
    assert.doesNotMatch(html, /\b[A-Z]{3,}_[A-Z_]+\b/, name + ': internal code shown')
    assert.doesNotMatch(html, /ready to sell|is live|mailto:/i, name)
    assert.ok(links(html).every(link => ['/onboarding?edit=1'].includes(link)), name)
    assert.match(html, /<form [^>]*action="\/onboarding"/, name + ': refresh')
    assert.doesNotMatch(html, /method="post"/i, name + ': the panel writes nothing')
  }
})

test('DRAFT_ONLY guidance assumes no saved draft, with or without a draft product', () => {
  const SetupPanel = panel()
  const sentence = 'There are no published variants to check for a USD price.'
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

test('named shop gets one operator request even with downstream dependencies', () => {
  const view = structuredClone(fixtures.empty)
  Object.assign(view.steps[0], { state: 'done', reason: null })
  const SetupPanel = panel()
  const html = renderToStaticMarkup(h(SetupPanel, { view }))
  assert.match(nextCard(html), /Your operator adds products to this shop. Share the details below with them, then refresh your checks\./)
  assert.match(nextCard(html), /Ask your operator/)
  assert.deepEqual(renderedRequests(html), [requests.PRODUCT_REQUIRED])
  assert.deepEqual(renderedRequests(nextCard(html)), [requests.PRODUCT_REQUIRED])
})

test('merchant workspace never reads the operator origin or offers native access', () => {
  for (const file of ['page.tsx','setup-panel.tsx']) {
    const code = readFileSync(new URL('src/app/(merchant)/onboarding/' + file, storefront), 'utf8')
    assert.doesNotMatch(code, /adminOrigin|MERQLOOM_MERCHANT_ADMIN_ORIGIN|Manage products|Open Products|Open Inventory|\/app\//i)
  }
})

// ---- MC-01: whose step it is, and one tally of the checks, both from the single SetupView read ----
const owner = html => nextCard(html)?.match(/<p class="owner">(.*?)<\/p>/)?.[1] ?? null
const tallyOf = html => html.match(/<p class="tally">(.*?)<\/p>/)?.[1] ?? null
// An independent reading of one step's state and reason (the panel's own rules, restated from the labels a merchant sees).
const bucket = step => step.state === 'done' ? 'done' : step.state === 'unknown' ? 'unverified' : step.state === 'unavailable' ? 'unavailable'
  : ['NAME_REQUIRED'].includes(step.reason) ? 'you'
    : ['PRICE_REQUIRED', 'STOCK_REQUIRED', 'SHIPPING_UNVERIFIED', 'POLICY_UNVERIFIED'].includes(step.reason) ? 'waiting'
      : (step.id !== 'region' && step.reason === 'REGION_NOT_PH_USD') || (step.id !== 'product' && step.reason === 'PRODUCT_REQUIRED') ? 'waiting' : 'operator'
const phrase = { done: n => `${n} done`, you: n => `${n} for you`, operator: n => `${n} for your operator`, waiting: n => `${n} waiting`,
  unverified: n => `${n} not verified`, unavailable: n => `${n} not available` }
const expectedTally = (steps, suffix = '') => {
  const counts = {}
  for (const step of steps) counts[bucket(step)] = (counts[bucket(step)] ?? 0) + 1
  return `${steps.length} ${steps.length === 1 ? 'check' : 'checks'}${suffix}: ` + Object.keys(phrase).filter(key => counts[key]).map(key => phrase[key](counts[key])).join(', ') + '.'
}

test('MC-01: the next step says whose it is: you, your operator, or no line when nothing is open', () => {
  const SetupPanel = panel()
  for (const [name, view] of assigned) {
    const html = renderToStaticMarkup(h(SetupPanel, { view }))
    const open = view.steps.find(step => ['you', 'operator'].includes(bucket(step)))
    const expected = !open ? null : bucket(open) === 'you' ? 'Owner: <strong>You</strong>' : 'Owner: <strong>Your operator</strong>'
    assert.equal(owner(html), expected, name)
    assert.equal((html.match(/class="owner"/g) ?? []).length, expected ? 1 : 0, name + ': one owner line, only in the next-step card')
  }
})

test('MC-01: one tally of the checks from the real steps, each counted once, no percentage and no x of 9', () => {
  const SetupPanel = panel()
  for (const [name, view] of assigned) {
    const html = renderToStaticMarkup(h(SetupPanel, { view }))
    assert.equal(tallyOf(html), expectedTally(view.steps), name)
    assert.equal((html.match(/class="tally"/g) ?? []).length, 1, name + ': one tally')
    const total = [...tallyOf(html).matchAll(/(\d+) (?:done|for you|for your operator|waiting|not verified|not available)/g)].reduce((sum, m) => sum + Number(m[1]), 0)
    assert.equal(total, view.steps.length, name + ': every check once')
    assert.doesNotMatch(tallyOf(html), /%|\bof 9\b|complete/i, name)
  }
  assert.equal(tallyOf(renderToStaticMarkup(h(SetupPanel, { view: fixtures.empty }))), '9 checks: 1 done, 1 for you, 1 for your operator, 3 waiting, 1 not verified, 2 not available.')
  assert.equal(tallyOf(renderToStaticMarkup(h(SetupPanel, { view: fixtures.catalogConfigured }))), '9 checks: 6 done, 1 not verified, 2 not available.')
})

test('MC-01: waiting stays apart from not verified and not available, and the counts are unchanged', () => {
  const SetupPanel = panel()
  const html = renderToStaticMarkup(h(SetupPanel, { view: fixtures.splitPriceStock }))
  const t = tallyOf(html)
  assert.ok(t.includes('1 for your operator') && t.includes('1 waiting') && t.includes('1 not verified') && t.includes('2 not available'), t)
  const { drafts, published, eligibleVariants } = fixtures.splitPriceStock.counts
  for (const [label, value] of [['Draft products', drafts], ['Published products', published], ['Variants priced and in stock', eligibleVariants]])
    assert.ok(html.includes(`<dt>${label}</dt><dd>${value}</dd>`), label)
})

test('MC-01: a preview or publishing row that shows its own content is not counted as a check with a status', () => {
  const SetupPanel = panel()
  const view = fixtures.catalogConfigured
  const both = renderToStaticMarkup(h(SetupPanel, { view, presentation: true, publication: 'Version 1 is live.' }))
  assert.equal(tallyOf(both), expectedTally(view.steps.filter(step => !['preview', 'publish'].includes(step.id)), ' with a status'))
  const one = renderToStaticMarkup(h(SetupPanel, { view, presentation: true }))
  assert.equal(tallyOf(one), expectedTally(view.steps.filter(step => step.id !== 'preview'), ' with a status'))
  assert.equal(tallyOf(both), '7 checks with a status: 6 done, 1 not verified.')
})

test('MC-01: the tally counts in the singular too', () => {
  const { summarize } = panel.module ?? compileSummary()
  assert.equal(summarize([{ id: 'identity', state: 'done', reason: null }]), '1 check: 1 done.')
  assert.equal(summarize([{ id: 'identity', state: 'done', reason: null }, { id: 'region', state: 'done', reason: null }]), '2 checks: 2 done.')
})
function compileSummary() {
  return compile('setup-panel.tsx', {
    'react/jsx-runtime': load('react/jsx-runtime'),
    'next/link': { __esModule: true, default: ({ prefetch: _, ...props }) => h('a', props) },
    '../../store/pending-button': { __esModule: true, default: ({ children, pending: _, ...props }) => h('button', { type: 'submit', ...props }, children) },
    './setup-view': decoder(),
    './product-guide': compile('product-guide.tsx', { 'react/jsx-runtime': load('react/jsx-runtime') }),
  })
}

test('MC-01: every phase of the stack plan has a capture plan, and its prepare steps are known', async () => {
  const plan = (await import(new URL('./mc01-runner.mjs', import.meta.url))).default
  const spec = readFileSync(new URL('./mc01-browser.js', import.meta.url), 'utf8')
  const prepare = readFileSync(new URL('./merchant-setup-integration.test.mjs', import.meta.url), 'utf8')
  for (const phase of plan.phases) {
    assert.ok(spec.includes(`'${phase.name}'`), phase.name + ': capture plan')
    for (const [kind, name] of phase.steps ?? []) if (kind === 'prep') assert.ok(prepare.includes(`'${name}'`), name + ': prepare step')
  }
  assert.doesNotMatch(spec, /admin|api[_-]?key|secret/i, 'no Admin path or credential material in the capture spec')
})

// ---- MC-02: "nothing due from you" is not "ready" or "live"; the publication state already read for the page says which ----
const caughtUp = fixtures.catalogConfigured
test('MC-02: with nothing due, the card says so plainly and never "All caught up"', () => {
  const SetupPanel = panel()
  for (const name of ['catalogConfigured', 'unverifiedShipping', 'conditionalDelivery']) {
    const html = renderToStaticMarkup(h(SetupPanel, { view: fixtures[name] }))
    assert.match(nextCard(html), /<h2 id="setup-next">Next step: Nothing due from you<\/h2>/, name)
    assert.ok(nextCard(html).includes(none), name + ': keeps the sentence')
    assert.doesNotMatch(html, /All caught up/i, name)
  }
})

test('MC-02: without the publication proof the card says publishing is not available here, never that the shop is ready or live', () => {
  const html = renderToStaticMarkup(h(panel(), { view: caughtUp }))
  assert.ok(nextCard(html).includes('Publishing from here is not available.'))
  assert.doesNotMatch(nextCard(html), /Publication is unavailable|ready|\blive\b/i)
})

test('MC-02: with the publication proof the card repeats the verified publication state, word for word', () => {
  const SetupPanel = panel()
  for (const publication of ['Not published yet.', 'Version 2 is live. Saved details match the live version.', 'Version 3 is live. Saved details differ from the live version.']) {
    const html = renderToStaticMarkup(h(SetupPanel, { view: caughtUp, publication, presentation: true }))
    assert.ok(nextCard(html).includes(none + '. ' + publication), publication)
    assert.doesNotMatch(nextCard(html), /Publishing from here is not available|ready to sell/i, publication)
  }
})

test('MC-02: an open task keeps its own card; the publication text is not added to it', () => {
  const html = renderToStaticMarkup(h(panel(), { view: fixtures.draft, publication: 'Not published yet.' }))
  assert.ok(nextCard(html).includes('There are no published variants'))
  assert.ok(!nextCard(html).includes('Not published yet.'))
  assert.doesNotMatch(nextCard(html), /Nothing due from you/)
})

test('MC-02: every phase of the stack plan has a capture plan, and its prepare steps are known', async () => {
  const plan = (await import(new URL('./mc02-runner.mjs', import.meta.url))).default
  const spec = readFileSync(new URL('./mc02-browser.js', import.meta.url), 'utf8')
  const prepare = readFileSync(new URL('./merchant-setup-integration.test.mjs', import.meta.url), 'utf8')
  for (const phase of plan.phases) {
    assert.ok(spec.includes(`'${phase.name}'`), phase.name + ': capture plan')
    for (const [kind, name] of phase.steps ?? []) if (kind === 'prep') assert.ok(prepare.includes(`'${name}'`), name + ': prepare step')
  }
  assert.doesNotMatch(spec, /admin|api[_-]?key|secret/i, 'no Admin path or credential material in the capture spec')
})
