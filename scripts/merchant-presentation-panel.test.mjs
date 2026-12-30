// C2-P-U: the presentation editor and the private preview catalog, rendered against docs/handoffs/C2-PRESENTATION.json.
// Needs the installed storefront dependencies; no backend, database or network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const fixtures = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-PRESENTATION.json', import.meta.url), 'utf8'))

function compile(dir, file, stubs = {}) {
  const source = readFileSync(new URL('src/app/' + dir + '/' + file, storefront), 'utf8')
  assert.doesNotMatch(source, /server-only|cart-native|from '\.\.\//, file + ' imports only itself')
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
const preview = '(preview)/onboarding/preview', editor = '(merchant)/onboarding/presentation'
const money = () => compile(preview, 'preview-money.ts')
const catalog = () => compile(preview, 'preview-catalog.tsx', { 'react/jsx-runtime': load('react/jsx-runtime'), './preview-money': money() }).default
const formStubs = { 'react/jsx-runtime': load('react/jsx-runtime'), react: React, 'next/link': { __esModule: true, default: ({ prefetch: _, ...props }) => h('a', props) } }
const form = () => compile(editor, 'presentation-form.tsx', formStubs).default
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const rendered = view => renderToStaticMarkup(h(catalog(), { view }))

test('the preview formatter matches the retail USD format without importing it', () => {
  const retail = amount => new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'usd', currencyDisplay: 'code' }).format(amount)
  const { previewMoney } = money()
  for (const amount of [0, 0.5, 12.34, 18.5, 1000, 1234567.891, 0.005]) assert.equal(previewMoney(amount), retail(amount))
  assert.match(previewMoney(12.34), /^USD\s12\.34$/)
})

test('populated preview shows name, tagline, introduction, variants and the buying-off notice', () => {
  const view = fixtures.populatedPreview, out = rendered(view), plain = text(out)
  assert.match(out, /<h1[^>]*>Northlight Studio<\/h1>/)
  assert.equal(out.match(/<h1/g).length, 1)
  for (const expected of ['Room to think', 'Desk essentials.', 'Made for everyday use.', 'Desk Tray', 'Natural', 'Walnut', 'USD 12.34', 'USD 18.50', 'Buying is off in preview']) assert.ok(plain.includes(expected), expected)
  assert.equal(out.match(/Available/g).length, 2)
  assert.doesNotMatch(out, /<form|<button|<input|href=|\sid="[^"]*[0-9a-f]{8}|revision|Add to cart|checkout/i)
})

// C2-P1-U: copy for a valid preview with nothing to show. The request itself lives in ProductGuide on the setup page; here the
// preview explains the one unmet prerequisite and points to Back to setup. Wording is Astra's contract, kept in one table.
const emptyCopy = {
  REGION_NOT_PH_USD: 'This shop’s Philippine USD setup is not ready. Your operator checks it.',
  PRODUCT_REQUIRED: 'No product has been added to this shop yet. Your operator adds products.',
  DRAFT_ONLY: 'There are no published variants to check yet.',
  PRICE_MISSING_USD: 'A product variant needs a base price in USD before it can appear here.',
  PRICE_REQUIRED: 'Waiting for a USD price. Stock is checked after that.',
  SOURCE_NOT_DIRECT: 'A variant’s inventory is not verified as this shop’s own yet.',
  STOCK_UNMANAGED: 'A priced variant is not tracking inventory yet.',
  STOCK_BACKORDER: 'A priced variant still allows backorders. Preview needs tracked stock without them.',
  STOCK_NO_LOCATION: 'No stock location is linked to this shop’s sales channel yet.',
  STOCK_NONE: 'A priced variant has no available quantity at a linked stock location yet.',
  STOCK_REQUIRED: 'Waiting for the earlier checks to finish.',
}
const pointer = 'Back to setup has a request you can share with your operator.'
const withRequest = ['REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'DRAFT_ONLY', 'PRICE_MISSING_USD', 'SOURCE_NOT_DIRECT', 'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE']
const fallback = 'No product with a USD price and stock is ready to show yet.'
// The shared instruction matcher: an instruction to publish. Disclosure sentences such as "no published variants" are not instructions.
const publishInstruction = /\b(un)?publish (it|them|your|a|the|this|that)\b/i
const stepFor = reason => reason.startsWith('REGION') ? 'region' : reason.startsWith('PRODUCT') || reason === 'DRAFT_ONLY' ? 'product' : reason.startsWith('PRICE') ? 'price' : 'stock'

test('empty preview explains the one unmet prerequisite in operator wording, without a template or instruction to publish', () => {
  const out = rendered(fixtures.emptyPreview)
  assert.doesNotMatch(text(out), /Desk Tray/)
  assert.doesNotMatch(out, /<li/)
  assert.match(text(rendered(fixtures.emptyPreview)), /Nothing to preview yet/)
  const seen = new Set()
  for (const [reason, sentence] of Object.entries(emptyCopy)) {
    const view = structuredClone(fixtures.emptyPreview); view.catalog.firstStep = stepFor(reason); view.catalog.reason = reason
    const markup = rendered(view), words = text(markup)
    const guidance = words.replace(/^.*Nothing to preview yet\s*/, '').trim()
    assert.equal(guidance, sentence + (withRequest.includes(reason) ? ' ' + pointer : ''), reason)
    assert.doesNotMatch(words, new RegExp(reason.replaceAll('_', '[_ ]')), reason)
    assert.doesNotMatch(guidance, publishInstruction, reason)
    assert.doesNotMatch(guidance, /Add a product|\bin (Products|Inventory)\b|Admin|Open Products|Open Inventory|support|within|hours|ticket|contact/i, reason)
    assert.doesNotMatch(markup, /<(a|form|button|input|textarea)\b|href=|mailto:|tel:|\/app\//i, reason)
    seen.add(sentence)
  }
  assert.equal(seen.size, 11, 'guidance differs by reason')
  for (const reason of [null, 'SHIPPING_NONE_PH', 'UNKNOWN']) {
    const view = structuredClone(fixtures.emptyPreview); view.catalog.reason = reason
    assert.equal(text(rendered(view)).replace(/^.*Nothing to preview yet\s*/, '').trim(), fallback, String(reason))
  }
})

test('the publish-instruction matcher rejects instructions and allows disclosures', () => {
  for (const bad of ['Publish it to see it here.', 'Please publish your product.', 'You can unpublish a product.', 'Go and publish the product.'])
    assert.match(bad, publishInstruction, bad)
  for (const fine of ['There are no published variants to check yet.', 'Nothing has been published from this preview.',
    'Your shop introduction is private. Products shown here are already published and may be visible to buyers.',
    'Publishing a product can make it visible to buyers.'])
    assert.doesNotMatch(fine, publishInstruction, fine)
})

test('display limits are explained with shown and total counts', () => {
  const view = structuredClone(fixtures.populatedPreview)
  view.catalog.eligibleProducts = 25; view.catalog.eligibleVariants = 60
  view.catalog.products[0].total = 5; view.catalog.products[0].shown = 2
  const plain = text(rendered(view))
  assert.match(plain, /Showing 1 of 25 products/)
  assert.match(plain, /Showing 2 of 5 options/)
  const whole = text(rendered(fixtures.populatedPreview))
  assert.doesNotMatch(whole, /Showing/)
})

test('markup in saved text and titles is escaped and blank lines become paragraphs', () => {
  const view = structuredClone(fixtures.populatedPreview)
  view.name = '<img src=x onerror=alert(1)>'; view.tagline = '<b>t</b>'
  view.introduction = 'One\n\n\n\nTwo\nsame paragraph\n\n<script>x</script>'
  view.catalog.products[0].title = '<i>Tray</i>'
  const out = rendered(view)
  assert.doesNotMatch(out, /<img|<script|<b>|<i>/)
  assert.equal(out.match(/class="intro"[^>]*>(?:(?!<\/div>).)*/s)[0].match(/<p/g).length, 3)
})

test('the empty draft still renders a usable preview heading without introduction paragraphs', () => {
  const view = structuredClone(fixtures.emptyPreview); view.tagline = ''; view.introduction = ''
  const out = rendered(view)
  assert.match(out, /<h1[^>]*>Northlight Studio<\/h1>/)
  assert.doesNotMatch(out, /<p[^>]*>\s*<\/p>/)
})

const draft = fixtures.saved
const renderForm = (props = {}, feedback) => renderToStaticMarkup(h(form(), { draft, action: async () => ({}), ...props }, null))

test('editor posts the contract fields and is usable without scripting', () => {
  const out = renderForm()
  for (const name of ['tagline', 'introduction', 'preset', 'revision', 'intent']) assert.match(out, new RegExp('name="' + name + '"'), name)
  assert.match(out, /name="revision"[^>]*value="1"|value="1"[^>]*name="revision"/)
  assert.match(out, /<textarea[^>]*name="introduction"/)
  assert.match(out, /value="Room to think"/)
  assert.doesNotMatch(out, /maxLength|maxlength/)
  for (const intent of ['save', 'preview']) assert.match(out, new RegExp('<button[^>]*(name="intent"[^>]*value="' + intent + '"|value="' + intent + '"[^>]*name="intent")'), intent)
  assert.equal((out.match(/<form/g) || []).length, 1)
  assert.doesNotMatch(out, /type="radio"|<select/)
  assert.match(text(out), /Sage/)
  for (const id of ['tagline', 'introduction']) assert.match(out, new RegExp('<label[^>]*for="' + 'presentation-' + id))
})

test('editor counts code points after normalization and trim, never UTF-16 units', () => {
  const { countPresentationText } = form === undefined ? {} : compile(editor, 'presentation-form.tsx', formStubs)
  assert.equal(countPresentationText(' ' + '🌱'.repeat(120) + ' '), 120)
  assert.equal(countPresentationText('e\u0301'.repeat(120)), 120)
  assert.equal(countPresentationText('A\r\nB', true), 3)
  assert.equal(countPresentationText('👩\u200d💻'), 3)
})

test('the browser-side check mirrors the contract reference for every boundary and rejected character', () => {
  const { checkPresentationText } = compile(editor, 'presentation-form.tsx', formStubs)
  for (const [field, limit] of [['tagline', 120], ['introduction', 600]]) {
    for (const unit of ['a', '🌱', 'e\u0301']) {
      assert.deepEqual(checkPresentationText(field, unit.repeat(limit)), { ok: true, count: limit })
      assert.deepEqual(checkPresentationText(field, unit.repeat(limit + 1)), { ok: false, reason: 'length', count: limit + 1 })
    }
    for (const bad of ['\t', '\r', '\u202e', '\u200b', '\u2028', '\u2029', '\ud800']) assert.equal(checkPresentationText(field, bad + 'shop').reason, 'characters', JSON.stringify(bad))
    assert.equal(checkPresentationText(field, '').ok, true)
    assert.equal(checkPresentationText(field, '   ').count, 0)
  }
  assert.equal(checkPresentationText('introduction', 'A\r\nB').ok, true)
  assert.equal(checkPresentationText('tagline', 'A\nB').reason, 'characters')
  assert.equal(checkPresentationText('introduction', 'A\n\n\n\nB').ok, true)
  assert.equal(checkPresentationText('tagline', '👩\u200d💻').reason, 'characters')
  assert.equal(checkPresentationText('tagline', '❤\ufe0f').ok, true)
  assert.equal(checkPresentationText('tagline', '🇵🇭').count, 2)
  assert.equal(checkPresentationText('tagline', '\u00a0x').ok, true)
})

test('validation errors keep the typed input beside the field and explain invisible characters', () => {
  const feedback = { error: 'invalid', field: 'tagline', input: { tagline: 'bad\u200bone', introduction: 'Keep me', preset: 'sage' } }
  const out = renderToStaticMarkup(h(form(), { draft, action: async () => ({}), initialFeedback: feedback }, null))
  assert.match(out, /Keep me/)
  assert.match(out, /aria-invalid="true"/)
  assert.match(text(out), /invisible or formatting characters/i)
  assert.match(out, /role="alert"/)
  assert.doesNotMatch(out, /\u200b.*\u200b/s)
})

test('a conflict shows the current saved version and offers an explicit choice', () => {
  const feedback = { error: 'conflict', field: 'revision', input: { tagline: 'Mine', introduction: 'My intro', preset: 'sage' }, current: { ...fixtures.conflict.current, tagline: 'Theirs', revision: 4 } }
  const out = renderToStaticMarkup(h(form(), { draft, action: async () => ({}), initialFeedback: feedback }, null))
  const plain = text(out)
  assert.match(out, /My intro/)
  assert.match(out, /name="revision"[^>]*value="4"|value="4"[^>]*name="revision"/)
  assert.match(plain, /Theirs/)
  assert.match(plain, /Save my version/)
  assert.match(plain, /Use the saved version/)
  assert.doesNotMatch(plain, /revision 4|version 4/i)
})

test('a service failure keeps input and offers retry; nothing leaks internals', () => {
  const feedback = { error: 'service', input: { tagline: 'Keep', introduction: 'Me', preset: 'sage' } }
  const out = renderToStaticMarkup(h(form(), { draft, action: async () => ({}), initialFeedback: feedback }, null))
  assert.match(text(out), /couldn.t confirm the save/i)
  assert.match(out, /value="Keep"/)
  assert.doesNotMatch(out, /503|STALE|PREVIEW_UNAVAILABLE|INVALID_PRESENTATION/)
})

test('the saved confirmation lives inside the form and never sits beside an error', () => {
  const plainText = markup => text(markup)
  const withSaved = renderToStaticMarkup(h(form(), { draft, action: async () => ({}), saved: true }, null))
  assert.match(withSaved, /<form[^>]*>\s*<p[^>]*role="status"[^>]*>Presentation saved\.<\/p>/)
  assert.equal(withSaved.match(/role="status"/g).length, 1)
  assert.doesNotMatch(plainText(renderToStaticMarkup(h(form(), { draft, action: async () => ({}) }, null))), /Presentation saved/)
  for (const feedback of [{ error: 'invalid', field: 'tagline', input: { tagline: 'a\u200bb', introduction: '', preset: 'sage' } },
    { error: 'service', input: { tagline: 'x', introduction: '', preset: 'sage' } },
    { error: 'conflict', field: 'revision', input: { tagline: 'x', introduction: '', preset: 'sage' }, current: { ...fixtures.conflict.current, revision: 4 } }]) {
    const out = renderToStaticMarkup(h(form(), { draft, action: async () => ({}), saved: true, initialFeedback: feedback }, null))
    assert.doesNotMatch(plainText(out), /Presentation saved/, feedback.error)
  }
})

test('the form posts scriptless submissions to the clean editor URL', () => {
  const calls = []
  const stubs = { ...formStubs, react: { ...React, useActionState: (...args) => { calls.push(args); return React.useActionState(...args) } } }
  const Form = compile(editor, 'presentation-form.tsx', stubs).default
  renderToStaticMarkup(h(Form, { draft, action: async () => ({}) }, null))
  assert.equal(calls[0][2], '/onboarding/presentation')
})

test('typed text only counts as an edit when it differs from what the server would store', () => {
  const { presentationDirty } = compile(editor, 'presentation-form.tsx', formStubs)
  const saved = { tagline: 'Room to think', introduction: 'Desk essentials.\nMade for everyday use.' }
  assert.equal(presentationDirty(saved, {}), false)
  assert.equal(presentationDirty(saved, { tagline: '  Room to think  ' }), false)
  assert.equal(presentationDirty(saved, { introduction: 'Desk essentials.\r\nMade for everyday use.' }), false)
  assert.equal(presentationDirty(saved, { tagline: 'e\u0301' }), true)
  assert.equal(presentationDirty({ tagline: 'é', introduction: '' }, { tagline: 'e\u0301' }), false)
  assert.equal(presentationDirty(saved, { tagline: 'Room to think!' }), true)
  assert.equal(presentationDirty(saved, { introduction: '' }), true)
})

test('new feedback after an unchanged re-save is never swallowed by the saved confirmation', () => {
  const unchanged = { tagline: draft.tagline, introduction: draft.introduction, preset: 'sage' }
  for (const feedback of [{ error: 'service', input: unchanged },
    { error: 'conflict', field: 'revision', input: unchanged, current: { ...fixtures.conflict.current, tagline: 'Theirs', revision: 4 } }]) {
    const out = renderToStaticMarkup(h(form(), { draft, action: async () => ({}), saved: true, initialFeedback: feedback }, null))
    assert.match(out, /role="alert"/, feedback.error)
    assert.doesNotMatch(text(out), /Presentation saved/, feedback.error)
  }
})
