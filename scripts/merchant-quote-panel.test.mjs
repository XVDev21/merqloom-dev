// C3-U: the quote request interface, rendered as static markup against docs/handoffs/C3-PLATFORM.md (Amendment 1).
// Needs the installed storefront dependencies; no backend, database, provider or network. The server actions, the proxy and the
// pages that call these components belong to C3-I, so every action here is a stand-in function.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const dir = '(merchant)/onboarding/quote/'
const read = path => readFileSync(new URL('src/app/' + path, storefront), 'utf8')
const has = path => existsSync(new URL('src/app/' + path, storefront))
const examples = JSON.parse(readFileSync(new URL('../docs/handoffs/C3-PLATFORM.json', import.meta.url), 'utf8'))

function compile(path, stubs = {}) {
  const js = ts.transpileModule(read(path), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
    assert.ok(id in stubs, path + ': unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  return loaded.exports
}
const styleStub = { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
const runtime = { 'react/jsx-runtime': load('react/jsx-runtime'), react: React }
const view = () => compile(dir + 'view.ts')
const form = () => compile(dir + 'quote-form.tsx', { ...runtime, './view': view(), './quote.module.css': styleStub })
const pendingStub = { __esModule: true, default: ({ children, pending }) => h('button', { type: 'submit' }, h('span', null, children), h('span', { 'aria-hidden': 'true' }, pending)) }
const status = () => compile(dir + 'quote-status.tsx', { ...runtime, '../../../store/pending-button': pendingStub, './view': view(), './quote-form': form(), './quote.module.css': styleStub })
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/’/g, "'").replace(/\s+/g, ' ').trim()
// What a sighted or screen-reader user gets: stacked spans that are not active are aria-hidden.
const visible = markup => text(markup.replace(/<span [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, ''))
const submit = async () => ({})
const withdraw = async () => {}
// Amendment 1 adds canRequest, nextAt and a rate-limited example to the JSON; until it merges they are layered on here with the same values.
const get = name => name === 'closed-rate-limited'
  ? { ...get('closed'), canRequest: false, nextAt: '2026-12-25T02:15:00.000Z' }
  : name === 'none-rate-limited'
  ? { ...examples.get.none, requestKey: '5c1d9e2f-7a3b-4c8d-9e0f-1a2b3c4d5e6f', canRequest: false, nextAt: '2026-12-25T02:15:00.000Z' }
  : ['none', 'closed'].includes(name) ? { canRequest: true, nextAt: null, ...examples.get[name] } : examples.get[name]
const render = (name, props = {}) => renderToStaticMarkup(h(status().default, { view: get(name), submit, withdraw, ...props }))
const inputs = markup => [...markup.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)].map(match => match[0])
const named = (markup, name) => inputs(markup).find(tag => new RegExp(`name="${name}"`).test(tag))

test('the interface files and the stylesheet exist', () => {
  for (const file of ['view.ts', 'quote-form.tsx', 'quote-status.tsx', 'quote.module.css']) assert.ok(has(dir + file), file)
})

test('text rules: NFC, trim, code points, line feeds only in the multi-line fields', () => {
  const { checkQuoteText } = view()
  assert.equal(checkQuoteText('businessName', 'A').reason, 'length')
  assert.equal(checkQuoteText('businessName', 'AB').ok, true)
  assert.equal(checkQuoteText('businessName', ' '.repeat(5)).reason, 'required')
  assert.equal(checkQuoteText('businessName', 'x'.repeat(80)).ok, true)
  assert.equal(checkQuoteText('businessName', 'x'.repeat(81)).reason, 'length')
  assert.equal(checkQuoteText('productSummary', 'x'.repeat(9)).reason, 'length')
  assert.equal(checkQuoteText('productSummary', 'x'.repeat(10)).ok, true)
  assert.equal(checkQuoteText('productSummary', 'x'.repeat(280)).ok, true)
  assert.equal(checkQuoteText('productSummary', 'x'.repeat(281)).reason, 'length')
  assert.equal(checkQuoteText('note', '').ok, true)
  assert.equal(checkQuoteText('note', 'x'.repeat(1000)).ok, true)
  assert.equal(checkQuoteText('note', 'x'.repeat(1001)).reason, 'length')
  // Code points, not UTF-16 units: 280 emoji is 280 characters.
  assert.equal(checkQuoteText('productSummary', '😀'.repeat(280)).ok, true)
  assert.equal(checkQuoteText('productSummary', '😀'.repeat(281)).reason, 'length')
  // Normalised before counting: a combining sequence is one character once composed.
  assert.equal(checkQuoteText('businessName', 'Cafe\u0301').count, 4)
  // Line feeds and CRLF are fine in the summary and the note, never in the business name.
  assert.equal(checkQuoteText('note', 'one\r\ntwo\nthree').ok, true)
  assert.equal(checkQuoteText('note', 'one\r\ntwo').count, 7)
  assert.equal(checkQuoteText('productSummary', 'Desk trays\nand pouches').ok, true)
  assert.equal(checkQuoteText('businessName', 'Halo\nDesk').reason, 'characters')
  for (const bad of ['a\u0000b', 'a\u200db', 'a\u2028b', 'a\ufeffb', 'a\tb']) assert.equal(checkQuoteText('businessName', 'Halo' + bad).reason, 'characters', JSON.stringify(bad))
  assert.equal(checkQuoteText('note', 'bad \ud800 pair').reason, 'characters')
})

test('dates are shown in Asia/Manila, including across midnight', () => {
  const { formatManilaDate, formatManilaDateTime } = view()
  assert.equal(formatManilaDate('2026-12-24T02:15:00.000Z'), '24 December 2026')
  assert.equal(formatManilaDate('2026-12-24T15:59:59.000Z'), '24 December 2026')
  assert.equal(formatManilaDate('2026-12-24T16:00:00.000Z'), '25 December 2026')
  assert.equal(formatManilaDate('2026-12-31T17:00:00.000Z'), '1 January 2027')
  assert.equal(formatManilaDateTime('2026-12-25T02:15:00.000Z'), '25 December 2026, 10:15 am')
  assert.equal(formatManilaDateTime('2026-12-24T16:05:00.000Z'), '25 December 2026, 12:05 am')
  assert.equal(formatManilaDateTime('2026-12-24T04:00:00.000Z'), '24 December 2026, 12:00 pm')
  assert.equal(formatManilaDateTime('2026-12-24T11:30:00.000Z'), '24 December 2026, 7:30 pm')
})

test('none: the form, the contact address and the non-commitment sentence', () => {
  const markup = render('none')
  const t = visible(markup)
  assert.match(t, /Request a quote/)
  assert.match(t, /applicant-one@example\.test/)
  assert.match(t, /A quote request doesn't assign a store, publish anything, take payment or create a commitment\./)
  for (const name of ['businessName', 'productSummary', 'catalogSize', 'stockSource', 'launchWindow', 'note', 'consent', 'requestKey']) assert.ok(named(markup, name), name)
  assert.match(named(markup, 'requestKey'), /type="hidden"/)
  assert.match(named(markup, 'requestKey'), new RegExp(`value="${get('none').requestKey}"`))
  assert.match(named(markup, 'consent'), /type="checkbox"/)
  assert.doesNotMatch(named(markup, 'consent'), /checked/)
  assert.match(t, /Merqloom may contact me at this address about this request\./)
  assert.match(markup, /<form\b/)
  assert.doesNotMatch(markup, /Withdraw/)
})

test('every field is labelled, bounded and tied to its guidance', () => {
  const markup = render('none')
  for (const id of ['businessName', 'productSummary', 'catalogSize', 'stockSource', 'launchWindow', 'note', 'consent']) {
    assert.match(markup, new RegExp(`<label[^>]*for="quote-${id}"`), id + ' label')
    assert.match(named(markup, id), new RegExp(`id="quote-${id}"`), id + ' id')
  }
  for (const id of ['businessName', 'productSummary', 'note']) assert.match(named(markup, id), /aria-describedby="quote-[A-Za-z]+-hint/, id + ' hint')
  assert.match(named(markup, 'businessName'), /autoComplete="organization"|autocomplete="organization"/)
  assert.match(named(markup, 'businessName'), /required=""/)
  assert.doesNotMatch(named(markup, 'note'), /required/)
  assert.match(named(markup, 'productSummary'), /^<textarea/)
  assert.match(named(markup, 'note'), /^<textarea/)
  assert.match(named(markup, 'catalogSize'), /^<select/)
  const t = visible(markup)
  assert.match(t, /2 to 80 characters/)
  assert.match(t, /10 to 280 characters/)
  assert.match(t, /Up to 1,000 characters/)
  // The select options carry the contract values, with a disabled placeholder so a choice is deliberate.
  for (const value of ['1-10', '11-50', '51-200', 'over-200', 'held', 'supplier', 'both', 'unsure', 'within-1-month', '1-3-months', 'later']) {
    assert.match(markup, new RegExp(`<option[^>]*value="${value}"`), value)
  }
  assert.match(markup, /<option[^>]*value=""[^>]*disabled=""[^>]*selected=""|<option[^>]*disabled=""[^>]*value=""|<option[^>]*value=""[^>]*disabled/)
  // Neutral labels: no promise of supplier support, and a unit for the catalogue size.
  assert.match(t, /1 to 10 products/)
  assert.doesNotMatch(t, /supplier (ordering|dispatch|sync)/i)
})

test('submitting: both labels share one cell so the button keeps its size', () => {
  const markup = render('none')
  const button = markup.match(/<button\b[^>]*type="submit"[^>]*>[\s\S]*?<\/button>/)[0]
  assert.match(button, /Send request/)
  assert.match(button, /Sending…/)
  assert.match(button, /aria-hidden="true"/)
  assert.doesNotMatch(button, /\sdisabled(=|\s|>)/)
})

test('field errors: linked summary, inline messages, input and request key preserved', () => {
  const input = { requestKey: get('none').requestKey, businessName: 'H', productSummary: 'Small-batch timber desk accessories.', catalogSize: '11-50', stockSource: 'both', launchWindow: 'later', note: 'line one\nline two', consent: true }
  const markup = render('none', { initialFeedback: { error: 'invalid', fields: ['businessName', 'consent', 'bogus'], input } })
  const t = text(markup)
  assert.match(markup, /<div[^>]*role="alert"[^>]*tabindex="-1"|<div[^>]*tabindex="-1"[^>]*role="alert"/)
  assert.match(t, /Check these fields/)
  assert.match(markup, /<a href="#quote-businessName">/)
  assert.match(markup, /<a href="#quote-consent">/)
  assert.match(t, /Enter your business name, 2 to 80 characters\./)
  assert.match(t, /Tick the box so we know we may contact you\./)
  assert.match(named(markup, 'businessName'), /aria-invalid="true"/)
  assert.match(named(markup, 'businessName'), /aria-describedby="[^"]*quote-businessName-error/)
  assert.match(named(markup, 'businessName'), /value="H"/)
  assert.match(markup, /<textarea[^>]*name="productSummary"[^>]*>Small-batch timber desk accessories\.<\/textarea>/)
  assert.match(markup, /<textarea[^>]*name="note"[^>]*>line one\nline two<\/textarea>/)
  assert.match(markup, /<option[^>]*value="11-50"[^>]*selected=""|<option[^>]*selected=""[^>]*value="11-50"/)
  assert.match(named(markup, 'consent'), /checked/)
  assert.match(named(markup, 'requestKey'), new RegExp(`value="${input.requestKey}"`))
  // An unknown field name from the server never breaks the page or invents a link.
  assert.doesNotMatch(markup, /#quote-bogus/)
  assert.match(t, /Check the form and try again\./)
})

test('typed text is escaped, never rendered as markup', () => {
  const input = { requestKey: get('none').requestKey, businessName: '<img src=x onerror=alert(1)>', productSummary: '"><script>alert(1)</script>', catalogSize: '1-10', stockSource: 'held', launchWindow: 'later', note: '', consent: false }
  const markup = render('none', { initialFeedback: { error: 'invalid', fields: ['businessName'], input } })
  assert.doesNotMatch(markup, /<img src=x|<script>alert/)
  const open = { ...get('open'), request: { ...get('open').request, businessName: '<b>Halo</b>', note: '<i>hi</i>\nsecond' } }
  const status = renderToStaticMarkup(h(status_().default, { view: open, submit, withdraw }))
  assert.doesNotMatch(status, /<b>Halo|<i>hi/)
  assert.match(status, /&lt;b&gt;Halo&lt;\/b&gt;/)
})
const status_ = status

test('too many and too large: input is kept and the message is plain', () => {
  const input = { requestKey: get('none').requestKey, businessName: 'Halo Desk Goods', productSummary: 'Small-batch timber desk accessories.', catalogSize: '1-10', stockSource: 'held', launchWindow: 'later', note: '', consent: true }
  const limit = text(render('none', { initialFeedback: { error: 'limit', nextAt: '2026-12-25T02:15:00.000Z', input } }))
  assert.match(limit, /You've reached the limit of three requests in 24 hours\./)
  assert.match(limit, /You can send another after 25 December 2026, 10:15 am \(Asia\/Manila\)\./)
  const large = text(render('none', { initialFeedback: { error: 'large', input } }))
  assert.match(large, /That request is too long to send\. Shorten your answers and try again\./)
  // A 503 or a timeout is an uncertain redirect, never feedback, so there is no service feedback and no copy for it.
  assert.doesNotMatch(read(dir + 'view.ts') + read(dir + 'quote-form.tsx'), /serviceFeedback|'service'\s*\|[^\n]*QuoteFeedback|error\?: [^\n]*'service'/)
})

test('rate-limited none: the reason, the time, and no form', () => {
  const markup = render('none-rate-limited')
  const t = visible(markup)
  assert.match(t, /You've reached the limit of three requests in 24 hours\./)
  assert.match(t, /You can send another after 25 December 2026, 10:15 am \(Asia\/Manila\)\./)
  assert.doesNotMatch(markup, /<form\b/)
  assert.doesNotMatch(t, /tomorrow/i)
})

test('open: received, dated in Manila, summarised, withdrawable behind a native confirmation', () => {
  const markup = render('open')
  const t = visible(markup)
  assert.match(t, /Request received/)
  assert.match(t, /Submitted 24 December 2026/)
  assert.match(t, /Halo Desk Goods/)
  assert.match(t, /Small-batch timber desk accessories in two finishes\./)
  assert.match(t, /1 to 10 products/)
  assert.match(t, /applicant-one@example\.test/)
  assert.match(t, /A quote request doesn't assign a store, publish anything, take payment or create a commitment\./)
  assert.match(markup, /<details\b/)
  assert.match(t, /Withdrawing closes this request for good\. A later request counts toward the limit of three requests in 24 hours\./)
  assert.match(named(markup, 'id'), /type="hidden"/)
  assert.match(named(markup, 'id'), /value="mqr_01JQ0SYNTH0000000000000001"/)
  assert.match(named(markup, 'revision'), /value="1"/)
  // Neither the identifier nor the revision is ever shown as text.
  assert.doesNotMatch(t, /mqr_|revision/i)
  assert.doesNotMatch(markup, /<form[^>]*>[\s\S]*name="requestKey"/)
  assert.doesNotMatch(markup, /name="consent"/)
})

test('contacted: the contact date and the same withdraw path', () => {
  const markup = render('contacted')
  const t = visible(markup)
  assert.match(t, /We contacted you/)
  assert.match(t, /We contacted you on 24 December 2026\./)
  assert.match(named(markup, 'revision'), /value="2"/)
  assert.match(markup, /<details\b/)
})

test('closed: each outcome in plain words, and a new form only when allowed', () => {
  const closed = reason => ({ ...get('closed'), request: { ...get('closed').request, closeReason: reason } })
  const words = {
    quoted: /We replied with a quote\./,
    declined: /We couldn't take this request on\./,
    withdrawn: /You withdrew this request\./,
    'no-response': /We closed this request because we didn't hear back from you\./,
  }
  for (const [reason, pattern] of Object.entries(words)) {
    const markup = renderToStaticMarkup(h(status().default, { view: closed(reason), submit, withdraw }))
    const t = visible(markup)
    assert.match(t, pattern, reason)
    assert.match(t, /Closed on 26 December 2026\./, reason)
    assert.match(t, /Request a quote/, reason)
    assert.ok(named(markup, 'businessName'), reason + ' new form')
    assert.match(named(markup, 'requestKey'), new RegExp(`value="${get('closed').requestKey}"`))
    assert.doesNotMatch(markup, /<details\b/, reason + ' no withdraw')
    assert.doesNotMatch(t, /mqr_/)
  }
  const blocked = renderToStaticMarkup(h(status().default, { view: { ...get('closed'), canRequest: false, nextAt: '2026-12-27T01:00:00.000Z' }, submit, withdraw }))
  assert.doesNotMatch(blocked, /name="businessName"/)
  assert.match(visible(blocked), /You've reached the limit of three requests in 24 hours\. You can send another after 27 December 2026, 9:00 am \(Asia\/Manila\)\./)
  // An unknown reason from a newer server still gets an honest plain line.
  const odd = renderToStaticMarkup(h(status().default, { view: closed('something-new'), submit, withdraw }))
  assert.match(visible(odd), /This request is closed\./)
})

test('notices: conflict, uncertain, withdraw conflict', () => {
  const conflict = visible(render('open', { notice: 'conflict' }))
  assert.match(conflict, /This page was out of date\. Here is where your request stands\./)
  const stale = visible(render('contacted', { notice: 'withdraw-conflict' }))
  assert.match(stale, /Your request changed before we could withdraw it\. Check the status below\./)
  for (const notice of ['conflict', 'withdraw-conflict']) assert.match(render('open', { notice }), /role="status"|role="alert"/)
})

test('uncertain: the same reviewed request is sent again, nothing editable, nothing duplicated', () => {
  const retry = { requestKey: get('none').requestKey, businessName: 'Halo Desk Goods', productSummary: 'Small-batch timber desk accessories.', catalogSize: '1-10', stockSource: 'held', launchWindow: '1-3-months', note: 'two\nlines', consent: true }
  const markup = render('none', { notice: 'uncertain', retry })
  const t = visible(markup)
  assert.match(t, /We couldn't confirm your request\./)
  assert.match(t, /Sending it again is safe: it will not create a second request\./)
  assert.match(t, /Halo Desk Goods/)
  for (const [name, value] of Object.entries({ requestKey: retry.requestKey, businessName: retry.businessName, catalogSize: '1-10', stockSource: 'held', launchWindow: '1-3-months', consent: 'true' })) {
    assert.match(named(markup, name), /type="hidden"/, name)
    assert.match(named(markup, name), new RegExp(`value="${value}"`), name)
  }
  assert.match(markup, /<input[^>]*type="hidden"[^>]*name="note"[^>]*value="two\nlines"|<input[^>]*type="hidden"[^>]*name="note"[^>]*value="two&#10;lines"/)
  assert.match(markup, /Send the same request again/)
  assert.doesNotMatch(markup, /<textarea/)
  assert.doesNotMatch(markup, /<select/)
  assert.match(markup, /href="\/onboarding\/quote"/)
})

test('uncertain with the limit reached: no banner about a recap that is not shown', () => {
  const retry = { requestKey: get('none').requestKey, businessName: 'Halo Desk Goods', productSummary: 'Small-batch timber desk accessories.', catalogSize: '1-10', stockSource: 'held', launchWindow: 'later', note: '', consent: true }
  const markup = render('none-rate-limited', { notice: 'uncertain', retry })
  assert.doesNotMatch(text(markup), /couldn't confirm/)
  assert.match(text(markup), /You've reached the limit of three requests in 24 hours\./)
})

test('problem panels reuse the existing wording and write nothing else', () => {
  const { QuoteProblem } = status()
  const one = kind => renderToStaticMarkup(h(QuoteProblem, { kind }))
  assert.match(text(one('expired')), /Your session expired\. Your request was not sent\. Sign in again to continue\./)
  assert.match(one('expired'), /href="\/sign-in\?return=%2Fonboarding%2Fquote"/)
  assert.match(text(one('unavailable')), /Shop access is unavailable\./)
  assert.match(text(one('service')), /Quote requests are temporarily unavailable\./)
  assert.match(one('service'), /href="\/onboarding\/quote"/)
})

test('the onboarding card summarises each state with one link', () => {
  const { QuoteCard } = status()
  const card = (name, props = {}) => renderToStaticMarkup(h(QuoteCard, { view: get(name), ...props }))
  const links = markup => [...markup.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(match => [match[1], text(match[2])])
  assert.deepEqual(links(card('none')), [['/onboarding/quote', 'Request a quote']])
  assert.deepEqual(links(card('open')), [['/onboarding/quote', 'View your request']])
  assert.deepEqual(links(card('contacted')), [['/onboarding/quote', 'View your request']])
  assert.deepEqual(links(card('closed')), [['/onboarding/quote', 'Send a new request']])
  assert.deepEqual(links(card('none-rate-limited')), [['/onboarding/quote', 'View your request']])
  assert.match(text(card('open')), /Request received/)
  assert.match(text(card('contacted')), /We contacted you/)
  assert.match(text(card('none-rate-limited')), /You've reached the limit of three requests in 24 hours\./)
  assert.doesNotMatch(card('open'), /applicant-one@example\.test|Halo Desk Goods|mqr_/)
})

test('the onboarding card names the limit when the last request is closed and another is not allowed', () => {
  const markup = renderToStaticMarkup(h(status().QuoteCard, { view: get('closed-rate-limited') }))
  assert.match(text(markup), /You've reached the limit of three requests in 24 hours\./)
  assert.doesNotMatch(text(markup), /You withdrew|We replied|couldn't take/)
  assert.deepEqual([...markup.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(m => [m[1], text(m[2])]), [['/onboarding/quote', 'View your request']])
})

test('private details stay out of titles, attributes other than the form and any URL', () => {
  const markup = render('open')
  assert.doesNotMatch(markup.replace(/<p[^>]*>[^<]*applicant-one@example\.test[^<]*<\/p>|<strong[^>]*>applicant-one@example\.test<\/strong>/g, ''), /applicant-one@example\.test/)
  assert.doesNotMatch(markup, /href="[^"]*(@|mailto)/)
  assert.doesNotMatch(markup, /mailto:|tel:/)
})

test('view.ts carries the title and the copy; components import no router or storage', () => {
  const { quoteTitle } = view()
  assert.equal(quoteTitle, 'Quote request | Merqloom')
  for (const file of ['quote-form.tsx', 'quote-status.tsx', 'view.ts']) {
    const source = read(dir + file)
    assert.doesNotMatch(source, /next\/navigation|next\/router|localStorage|sessionStorage|document\.cookie|fetch\(/, file)
    assert.doesNotMatch(source, /mailto:|tel:|https?:\/\//, file)
  }
  assert.doesNotMatch(read(dir + 'quote-form.tsx'), /dangerouslySetInnerHTML/)
  assert.match(read(dir + 'quote-form.tsx'), /^'use client'/)
})

test('the stylesheet uses the merchant tokens only and respects reduced motion', () => {
  const css = read(dir + 'quote.module.css')
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|gradient|box-shadow|rgba?\(|hsla?\(/)
  assert.match(css, /prefers-reduced-motion/)
  assert.match(css, /min-height:\s*4[4-9]px|min-height:\s*5\dpx/)
  assert.match(css, /:focus-visible/)
  assert.match(css, /overflow-wrap:\s*anywhere/)
  assert.match(css, /minmax\(0,\s*1fr\)/)
})

// The Platform page (`/`) and its claims moved to scripts/dx-1-landing.test.mjs when DX-1 rebuilt it.

test('help: no chapter links to the removed order study or sample receipt, and none quotes it', () => {
  const chapters = compile('help/chapters.ts').chapters
  const everything = JSON.stringify(chapters)
  assert.doesNotMatch(everything, /example-order|\/studio\/|recorded|receipt and fulfillment|sample receipt|PHP|Illustrative/i)
  for (const chapter of chapters) assert.ok(chapter.href.startsWith('/') && !chapter.href.includes('#'), chapter.href)
  assert.deepEqual(chapters.map(chapter => chapter.href), ['/sign-in?mode=create', '/store', '/store', '/store/cart'])
  assert.deepEqual(chapters.map(chapter => chapter.slug), ['', 'stock-and-orders', 'shopping', 'checkout'])
  assert.ok(chapters.find(chapter => chapter.slug === 'checkout').answers.some(([q]) => /Will I be charged or receive a delivery/.test(q)))
  assert.equal(chapters.find(chapter => chapter.slug === 'checkout').title, 'Checkout and carts')
})

// ---- The claims register: every visible sentence on `/onboarding/quote` has a C3 entry, and every entry is on a page. ----
const leaf = /<(h1|h2|h3|p|li|dt|summary|figcaption|a|label|small|option|button)\b[^>]*>((?:(?!<(?:h1|h2|h3|p|li|dt|dd|summary|figcaption|a|label|small|option|button)\b)[\s\S])*?)<\/\1>/g
// Typed or account data (the email address, the summary values) is not copy; the sentences around it are.
const units = markup => [...markup.replace(/<span [^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/g, '').replace(/<strong class="email">[^<]*<\/strong>/g, '').replace(/<dd\b[\s\S]*?<\/dd>/g, '').matchAll(leaf)]
  .map(match => text(match[2])).filter(Boolean).map(unit => unit
    .replace(/\d{1,2} [A-Z][a-z]+ \d{4}, \d{1,2}:\d{2} [ap]m/g, '<date and time>').replace(/\d{1,2} [A-Z][a-z]+ \d{4}/g, '<date>').replace(/Currently \d+/g, 'Currently <count>'))
// Pending labels are hidden while idle, so the unit scan skips them; they are visible copy and are added by hand below.
async function claimUnits() {
  const found = new Set()
  const add = markup => units(markup).forEach(unit => found.add(unit))
  found.add('Sending…'); found.add('Withdrawing…')
  const input = { requestKey: get('none').requestKey, businessName: 'H', productSummary: 'short', catalogSize: '', stockSource: '', launchWindow: '', note: '', consent: false }
  const closed = reason => ({ ...get('closed'), request: { ...get('closed').request, closeReason: reason } })
  const views = [['none'], ['none-rate-limited'], ['open'], ['contacted'], ['open', { notice: 'conflict' }], ['contacted', { notice: 'withdraw-conflict' }],
    ['none', { initialFeedback: { error: 'invalid', fields: ['businessName', 'productSummary', 'catalogSize', 'stockSource', 'launchWindow', 'note', 'consent', 'bogus'], input } }],
    ['none', { initialFeedback: { error: 'limit', nextAt: '2026-12-25T02:15:00.000Z', input } }], ['none', { initialFeedback: { error: 'large', input } }],
    ['none', { notice: 'uncertain', retry: { ...input, businessName: 'Halo Desk Goods', productSummary: 'Small-batch timber desk accessories.', catalogSize: '1-10', stockSource: 'held', launchWindow: 'later', consent: true } }]]
  for (const [name, props] of views) add(render(name, props))
  for (const reason of ['quoted', 'declined', 'withdrawn', 'no-response', 'something-new']) add(renderToStaticMarkup(h(status().default, { view: closed(reason), submit, withdraw })))
  add(renderToStaticMarkup(h(status().default, { view: { ...get('closed'), canRequest: false, nextAt: '2026-12-27T01:00:00.000Z' }, submit, withdraw })))
  for (const kind of ['expired', 'unavailable', 'service']) add(renderToStaticMarkup(h(status().QuoteProblem, { kind })))
  for (const name of ['none', 'none-rate-limited', 'open', 'contacted', 'closed']) add(renderToStaticMarkup(h(status().QuoteCard, { view: get(name) })))
  return [...found].sort()
}
const register = () => {
  const doc = readFileSync(new URL('../docs/conversion/CLAIMS_REGISTER.md', import.meta.url), 'utf8')
  const section = doc.split(/^## /m).find(part => part.startsWith('C3 Platform and quote request')) ?? ''
  return section.split('\n').filter(line => /^\| C3-\d{3} \|/.test(line)).map(line => line.split('|').slice(1, -1).map(cell => cell.trim()))
}

test('claims: the C3 section has an entry for every visible sentence, and no entry that is not on a page', async () => {
  const rows = register()
  assert.ok(rows.length > 40, 'the C3 section lists the claims')
  const ids = rows.map(row => row[0])
  assert.equal(new Set(ids).size, ids.length, 'ids are unique')
  const registered = rows.map(row => row[1].replace(/’/g, "'"))
  const shown = await claimUnits()
  assert.deepEqual(shown.filter(unit => !registered.includes(unit)), [], 'rendered but not registered')
  assert.deepEqual(registered.filter(entry => !shown.includes(entry)), [], 'registered but never rendered')
  for (const row of rows) assert.ok(row[2] && row[3] && row[3].length > 12, row[0] + ' names its surface and evidence')
})

test('claims: no testimonial, count, rating, urgency, instant provisioning or price anywhere in the registered text', async () => {
  for (const unit of await claimUnits()) {
    assert.doesNotMatch(unit, /\binstant|\bimmediately|\bhurry|\blimited time|\bonly \d+ left|\d+\+? (?:merchants|shops|customers|stores)|\bstars?\b|\bPHP\b|[$₱]/i, unit)
  }
})

// MC-02: inside the workspace the quote card's heading sat under the global h2 rule and rendered in the old serif face.
test('MC-02: the quote card heading takes the site type, not the inherited serif', () => {
  const css = read(dir + 'quote.module.css')
  const rule = css.match(/\.card h2[^{,]*\{([^}]*)\}/g)?.find(text => /font/.test(text)) ?? ''
  assert.match(rule, /var\(--font\)/, 'a .card h2 rule sets the site font')
  assert.doesNotMatch(css, /georgia|serif/i)
})
