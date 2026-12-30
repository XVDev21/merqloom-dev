// C2-PUB-U: the publication review, version list, version detail and public introduction, rendered against
// docs/handoffs/C2-PUBLICATION.json. Needs the installed storefront dependencies; no backend, database or network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const fx = JSON.parse(readFileSync(new URL('../docs/handoffs/C2-PUBLICATION.json', import.meta.url), 'utf8'))

const merchant = '(merchant)/onboarding', publish = merchant + '/publish', storeDir = 'store'
function compile(dir, file, stubs = {}) {
  const source = readFileSync(new URL('src/app/' + dir + '/' + file, storefront), 'utf8')
  assert.doesNotMatch(source, /server-only|cart-native|\/view'|from '\.\.\/\.\./, file + ' imports only its own folder and the product guide')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('/action-icon')) return { __esModule:true, default:() => null } // DX-LIGHT: icons are dx-light-icons' subject
    if (id.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
    assert.ok(id in stubs, file + ': unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  return { source, ...loaded.exports }
}
const base = { 'react/jsx-runtime': load('react/jsx-runtime'), 'next/link': { __esModule: true, default: ({ prefetch: _, ...props }) => h('a', props) } }
const esm = module => ({ __esModule: true, ...module })
const guide = esm(compile(merchant, 'product-guide.tsx', { 'react/jsx-runtime': base['react/jsx-runtime'] }))
const review = () => compile(publish, 'publish-review.tsx', { ...base, '../product-guide': guide, './publication-status': status() })
const status = () => esm(compile(publish, 'publication-status.tsx', { ...base, react: React }))
const shared = () => ({ ...base, './publish-review': esm(review()) })
const list = () => compile(publish, 'version-list.tsx', shared()).default
const detail = () => compile(publish, 'version-detail.tsx', shared()).default
const intro = () => compile(storeDir, 'shop-introduction.tsx', base).default
const action = async () => {}
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ')
const pr = (view, extra = {}) => renderToStaticMarkup(h(review().default, { view, requestId: fx.requests.first.requestId, action, ...extra }))
const dt = (view, snapshot, extra = {}) => renderToStaticMarkup(h(detail(), { view, snapshot, requestId: fx.requests.restore.requestId, action, ...extra }))
const forms = markup => [...markup.matchAll(/<form[\s\S]*?<\/form>/g)].map(m => m[0])
const fields = form => Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(m => [m[1], m[2]]))

test('the thirteen blocker labels cover the contract vocabulary, and the two informational sentences are verbatim', () => {
  const { blockerText } = review()
  assert.deepEqual(Object.keys(blockerText), fx.blockerCodes)
  assert.equal(blockerText.SHIPPING_UNVERIFIED, 'We can’t confirm delivery to the Philippines from the current shipping settings. Your operator needs to review them before you can publish.')
  assert.equal(blockerText.POLICY_UNVERIFIED, 'Your shop policies haven’t been verified. Publication stays off until they’re approved.')
  for (const [code, sentence] of Object.entries(blockerText)) assert.doesNotMatch(sentence, /[A-Z]{3,}_[A-Z_]+|@|https?:|Admin|within|\bwill contact/, code)
})

test('blocked: the saved text and the reasons are shown, no publish control, no raw code, no ProductGuide for informational reasons', () => {
  const html = pr(fx.blocked), t = text(html)
  assert.equal(forms(html).length, 0)
  assert.match(t, /Northlight Studio/); assert.match(t, /Made for small desks/); assert.match(t, /Everyday tools for quiet work\./)
  assert.match(t, /We can’t confirm delivery to the Philippines/); assert.match(t, /Your shop policies haven’t been verified/)
  assert.doesNotMatch(html, /SHIPPING_UNVERIFIED|POLICY_UNVERIFIED|Share this text with your operator/)
  assert.match(t, /Not published yet/)
  assert.match(t, /purchasing are managed separately/i)
})

test('an actionable first reason shows exactly one ProductGuide request', () => {
  const view = { ...fx.blocked, blockers: ['PRODUCT_REQUIRED', 'STOCK_NONE', 'SHIPPING_UNVERIFIED', 'POLICY_UNVERIFIED'] }
  const html = pr(view)
  assert.equal((html.match(/Share this text with your operator/g) ?? []).length, 1)
  assert.match(text(html), /Please prepare my first product/)
  assert.doesNotMatch(text(html), /Please check the available quantity/)
})

test('ready: one confirmation form with exactly the publish request fields and no text in hidden fields', () => {
  const html = pr(fx.ready), [form] = forms(html)
  assert.equal(forms(html).length, 1)
  assert.deepEqual(fields(form), Object.fromEntries(Object.entries(fx.requests.first).map(([k, v]) => [k, String(v)])))
  assert.match(form, /<button[^>]*type="submit"[^>]*>Publish to buyers<\/button>/)
  assert.doesNotMatch(form, /Northlight|small desks/)
  assert.match(text(html), /can become public|will be public|public/i)
})

test('a verified policy is labelled synthetic; an unverified one is not', () => {
  const sentence = 'Synthetic policy approval for testing only.'
  for (const view of [fx.ready, fx.published, fx.edited, fx.stockLapsed]) assert.match(text(pr(view)), new RegExp(sentence.replaceAll('.', '\\.')))
  for (const view of [fx.blocked, fx.policyLapsed]) assert.doesNotMatch(text(pr(view)), /Synthetic policy/)
  // Other blockers do not hide it while policy is approved, and the restore review follows the same rule.
  assert.match(text(pr({ ...fx.ready, canPublish: false, blockers: ['STOCK_NONE'] })), /Synthetic policy approval for testing only\./)
  assert.match(text(dt(fx.stockLapsed, fx.detail.snapshot)), /Synthetic policy approval for testing only\./)
  assert.match(text(dt(fx.second, fx.detail.snapshot)), /Synthetic policy approval for testing only\./)
  for (const view of [fx.blocked, fx.policyLapsed]) assert.doesNotMatch(text(dt(view, fx.detail.snapshot)), /Synthetic policy/)
  assert.doesNotMatch(renderToStaticMarkup(h(intro(), { presentation: fx.public })), /Synthetic/)
  assert.equal(review().syntheticPolicy, sentence)
})

test('edited: the changed fields are named and the confirmation uses the current revisions', () => {
  const html = pr(fx.edited, { requestId: fx.requests.second.requestId }), t = text(html)
  assert.match(t, /Changed since the live version: name, tagline, introduction/i)
  assert.deepEqual(fields(forms(html)[0]), Object.fromEntries(Object.entries(fx.requests.second).map(([k, v]) => [k, String(v)])))
  assert.match(t, /version 1/i)
  assert.doesNotMatch(html, /draftRevision":|nameRevision":/)
})

test('published and equal: no ordinary confirmation, and the matching sentence is shown', () => {
  const html = pr(fx.published)
  assert.equal(forms(html).length, 0)
  assert.match(text(html), /This presentation matches the live version\./)
})

test('a restored live version warns that publishing the draft would replace it', () => {
  const t = text(pr(fx.restored))
  assert.match(t, /Publishing would replace the restored version/)
  assert.match(t, /Your current live version stays visible/)
})

test('manila time is absolute and named', () => {
  const t = text(pr(fx.published))
  assert.match(t, /Dec(ember)? 21, 2026/); assert.match(t, /5:01\s?PM/); assert.match(t, /Manila time/)
})

test('notices: success needs the fresh read, failures are alerts, and expired renders nothing private', () => {
  const ok = pr(fx.published, { notice: 'published' })
  assert.match(ok, /role="status"/); assert.match(ok, /tabindex="-1"/i); assert.match(text(ok), /Version 1 is live\./)
  assert.doesNotMatch(pr(fx.ready, { notice: 'published' }), /is live\./)
  assert.match(text(pr(fx.restored, { notice: 'restored' })), /Version 3 is live\. It restores version 1\./)
  for (const n of ['service', 'conflict', 'reused', 'already-live', 'not-ready']) assert.match(pr(fx.ready, { notice: n }), /role="alert"/, n)
  assert.match(text(pr(fx.published, { notice: 'historical' })), /saved earlier/)
  const expired = pr(fx.edited, { notice: 'expired' })
  assert.match(text(expired), /Your session expired/); assert.doesNotMatch(expired, /Northlight|<form/)
  assert.doesNotMatch(pr(fx.ready, { notice: 'conflict' }) + pr(fx.ready, { notice: 'service' }), /is live\./)
})

test('retry: one "Check previous submission" form with only the original fields replaces the ordinary confirmation', () => {
  const html = pr(fx.second, { notice: 'service', retry: fx.requests.second, requestId: 'c2120000-0000-4000-8000-0000000000ff' })
  const all = forms(html)
  assert.equal(all.length, 1)
  assert.deepEqual(fields(all[0]), Object.fromEntries(Object.entries(fx.requests.second).map(([k, v]) => [k, String(v)])))
  assert.match(all[0], />Check previous submission<\/button>/)
  assert.doesNotMatch(html, />Publish to buyers</)
  assert.match(text(html), /may still take effect/)
  assert.doesNotMatch(html, /c2120000-0000-4000-8000-0000000000ff/)
  assert.doesNotMatch(html, /autoSubmit|requestSubmit|onLoad/i)
})

test('the version list shows ten text-free summaries newest first, live labelled, with a limit sentence', () => {
  const html = renderToStaticMarkup(h(list(), { view: fx.history12 })), t = text(html)
  const links = [...html.matchAll(/href="\/onboarding\/publish\/versions\/(\d+)"/g)].map(m => Number(m[1]))
  assert.deepEqual(links, [12, 11, 10, 9, 8, 7, 6, 5, 4, 3])
  assert.match(t, /Version 12 .*Live now/); assert.equal((t.match(/Live now/g) ?? []).length, 1)
  assert.doesNotMatch(t, /Northlight|Desk collection|From Manila/)
  assert.match(t, /most recent 10 versions/i)
  assert.match(html, /aria-label="View version 7"/)
  assert.match(text(renderToStaticMarkup(h(list(), { view: fx.restored }))), /Restored from version 1/)
  assert.match(text(renderToStaticMarkup(h(list(), { view: fx.blocked }))), /Nothing has been published yet/)
})

test('version detail: exact selected text, a restore form with the restore fields, and the new-version explanation', () => {
  const html = dt(fx.second, fx.detail.snapshot), t = text(html), [form] = forms(html)
  assert.match(t, /Version 1/); assert.match(t, /Northlight Studio/); assert.match(t, /Everyday tools for quiet work\./)
  assert.deepEqual(fields(form), Object.fromEntries(Object.entries(fx.requests.restore).map(([k, v]) => [k, String(v)])))
  assert.match(form, />Restore this version<\/button>/)
  assert.match(t, /creates a new version/i); assert.match(t, /draft, prices and stock are not changed/i)
  assert.doesNotMatch(form, /Northlight/)
})

test('detail: equal-content, live, and policy-lapsed states withhold the control', () => {
  const equal = dt(fx.restored, fx.detail.snapshot)
  assert.equal(forms(equal).length, 0); assert.match(text(equal), /This presentation matches the live version\./); assert.doesNotMatch(text(equal), /Live now|is the live version/)
  const live = dt(fx.published, fx.detail.snapshot)
  assert.equal(forms(live).length, 0); assert.match(text(live), /This is the live version\./)
  const lapsed = dt(fx.policyLapsed, fx.detail.snapshot)
  assert.equal(forms(lapsed).length, 0); assert.match(text(lapsed), /Your shop policies haven’t been verified/); assert.match(text(lapsed), /Northlight Studio/)
  const retry = dt(fx.policyLapsed, fx.detail.snapshot, { notice: 'service', retry: fx.requests.restore })
  assert.equal(forms(retry).length, 0)
})

test('detail retry: one check form with the original restore request and no fresh revisions', () => {
  const html = dt(fx.stockLapsed, fx.detail.snapshot, { notice: 'service', retry: fx.requests.restore, requestId: 'c2120000-0000-4000-8000-0000000000ee' })
  assert.equal(forms(html).length, 1)
  assert.deepEqual(fields(forms(html)[0]), Object.fromEntries(Object.entries(fx.requests.restore).map(([k, v]) => [k, String(v)])))
  assert.doesNotMatch(html, /Restore this version|c2120000-0000-4000-8000-0000000000ee/)
})

test('text renders as text: markup and line breaks in saved fields are escaped or preserved', () => {
  const evil = { ...fx.ready, draft: { ...fx.ready.draft, name: '<img src=x onerror=1>', tagline: '<script>1</script>', introduction: 'Line one\nLine <b>two</b>' } }
  // React appends its own form-replay <script> to server-action forms in static markup; only the saved text is under test.
  const html = pr(evil).replace(/<script>addEventListener[\s\S]*?<\/script>/, '')
  assert.doesNotMatch(html, /<img |<script|<b>/)
  assert.match(html, /white-space|pre-line|class="saved|class="text/)
})

test('the public introduction renders the validated fields with an h2 and nothing private', () => {
  const html = renderToStaticMarkup(h(intro(), { presentation: fx.public })), t = text(html)
  assert.match(html, /<h2/); assert.doesNotMatch(html, /<h1/)
  assert.match(t, /Northlight Studio/); assert.match(t, /Made for small desks/); assert.match(t, /Everyday tools for quiet work\./)
  assert.doesNotMatch(html, /sage|preset|<form|<a /i)
  const multi = renderToStaticMarkup(h(intro(), { presentation: { ...fx.public, tagline: '', introduction: '' } }))
  assert.match(text(multi), /Northlight Studio/); assert.doesNotMatch(multi, /<p[^>]*><\/p>/)
})

test('the status banner is the only client component and it only focuses itself', () => {
  const s = readFileSync(new URL('src/app/' + publish + '/publication-status.tsx', storefront), 'utf8')
  assert.match(s, /^'use client'/); assert.match(s, /\.focus\(\)/)
  assert.doesNotMatch(s, /localStorage|sessionStorage|document\.cookie|fetch\(|setTimeout|setInterval|\/admin/)
})

test('source hygiene: no client code, storage, Admin destinations or timers in the server components', () => {
  for (const [dir, file] of [[publish, 'publish-review.tsx'], [publish, 'version-list.tsx'], [publish, 'version-detail.tsx'], [storeDir, 'shop-introduction.tsx']]) {
    const s = readFileSync(new URL('src/app/' + dir + '/' + file, storefront), 'utf8')
    assert.doesNotMatch(s, /'use client'|localStorage|sessionStorage|document\.cookie|\/app\b|\/admin|setTimeout|setInterval|fetch\(/, file)
  }
})
