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

test('empty preview explains the first unfinished step and never says publish or shows demo products', () => {
  const out = rendered(fixtures.emptyPreview), plain = text(out)
  assert.match(plain, /Add a product/i)
  assert.doesNotMatch(plain, /publish|PRODUCT_REQUIRED|Desk Tray/i)
  assert.doesNotMatch(out, /<li/)
  const reasons = ['REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'DRAFT_ONLY', 'PRICE_MISSING_USD', 'PRICE_REQUIRED', 'SOURCE_NOT_DIRECT', 'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE', 'STOCK_REQUIRED']
  const seen = new Set()
  for (const reason of reasons) {
    const step = reason.startsWith('REGION') ? 'region' : reason.startsWith('PRODUCT') || reason === 'DRAFT_ONLY' ? 'product' : reason.startsWith('PRICE') ? 'price' : 'stock'
    const view = structuredClone(fixtures.emptyPreview); view.catalog.firstStep = step; view.catalog.reason = reason
    const words = text(rendered(view))
    assert.doesNotMatch(words, new RegExp(reason.replaceAll('_', '[_ ]')), reason)
    assert.doesNotMatch(words, /publish (a|the|your) product|publish to/i, reason)
    assert.match(words, /Nothing to preview yet/, reason)
    seen.add(words.replace(/^.*Nothing to preview yet/, ''))
  }
  assert.ok(seen.size >= 7, 'guidance differs by reason')
  const draft = structuredClone(fixtures.emptyPreview); draft.catalog.reason = 'DRAFT_ONLY'
  assert.match(text(rendered(draft)), /Publishing a product can make it visible to buyers/)
})

test('operator dependencies never become merchant actions', () => {
  for (const reason of ['REGION_NOT_PH_USD', 'SOURCE_NOT_DIRECT', 'STOCK_NO_LOCATION']) {
    const view = structuredClone(fixtures.emptyPreview); view.catalog.reason = reason
    assert.match(text(rendered(view)), /operator|support/i, reason)
  }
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
