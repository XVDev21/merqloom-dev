// C2-P1-U: the operator request guide, rendered against the exact copy table in docs/handoffs/C2-PRODUCT.md.
// Needs the installed storefront dependencies; no backend, database or network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const storefront = new URL('../apps/storefront/', import.meta.url)
const load = createRequire(new URL('package.json', storefront))
const ts = load('typescript'), React = load('react'), { renderToStaticMarkup } = load('react-dom/server')
const h = React.createElement
const dir = '(merchant)/onboarding'

function compile(file, stubs = {}) {
  const source = readFileSync(new URL('src/app/' + dir + '/' + file, storefront), 'utf8')
  assert.doesNotMatch(source, /server-only|cart-native|from '\.\.\/|fetch\(|process\.env/, file + ' stays standalone')
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', js)(id => {
    if (id.endsWith('.module.css')) return { __esModule: true, default: new Proxy({}, { get: (_, name) => String(name) }) }
    assert.ok(id in stubs, 'unexpected import ' + id)
    return stubs[id]
  }, loaded, loaded.exports)
  return loaded.exports
}
const Guide = () => compile('product-guide.tsx', { 'react/jsx-runtime': load('react/jsx-runtime') }).default
const render = reason => renderToStaticMarkup(h(Guide(), { reason }))
const text = markup => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()

// One source of truth: the table in the contract, so a wording change is a contract change, never a silent edit here.
const contract = readFileSync(new URL('../docs/handoffs/C2-PRODUCT.md', import.meta.url), 'utf8')
const table = Object.fromEntries([...contract.matchAll(/^\| ([A-Z_]+) \| (.+) \|$/gm)].map(match => [match[1], match[2]]))
const lead = 'Share this text with your operator. This page does not send it.'
const supported = ['PRODUCT_REQUIRED', 'REGION_NOT_PH_USD', 'DRAFT_ONLY', 'PRICE_MISSING_USD', 'SOURCE_NOT_DIRECT', 'STOCK_UNMANAGED',
  'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE', 'SHIPPING_NONE_PH', 'SHIPPING_PRICE_NOT_USD']

test('the contract table holds exactly the eleven supported reasons', () => {
  assert.deepEqual(Object.keys(table).sort(), [...supported].sort())
  assert.equal(table.PRODUCT_REQUIRED, 'Please prepare my first product. Product name: __. Variant: __. Price in USD: __. Available quantity: __.')
})

test('each supported reason renders the fixed lead line and its exact request, once', () => {
  for (const reason of supported) {
    const out = render(reason), plain = text(out)
    assert.equal(plain, lead + ' ' + table[reason], reason)
    assert.equal(out.match(/This page does not send it\./g).length, 1, reason)
    assert.equal(plain.split(table[reason]).length, 2, reason + ' repeats the request')
  }
})

test('every other reason renders nothing at all', () => {
  const others = ['PRICE_REQUIRED', 'STOCK_REQUIRED', 'SHIPPING_UNVERIFIED', 'POLICY_UNVERIFIED', 'PREVIEW_UNAVAILABLE', 'PUBLISH_UNAVAILABLE',
    'NAME_REQUIRED', '', ' ', 'product_required', 'UNKNOWN_CODE', 'constructor', 'toString', '__proto__', 'hasOwnProperty']
  for (const reason of others) assert.equal(render(reason), '', JSON.stringify(reason))
})

test('the request is plain selectable text, never a control, link, form or promise', () => {
  for (const reason of supported) {
    const out = render(reason)
    assert.doesNotMatch(out, /<(form|button|input|textarea|select|a|svg|img|iframe|script)\b|href=|mailto:|tel:|onclick|contenteditable|aria-hidden|style=/i, reason)
    assert.match(out, /<p[^>]*>[^<]*<\/p>/, reason + ' text is real paragraph text')
    assert.doesNotMatch(text(out), /within|hours|days|we will|ticket|contact us|support|email|phone|sent!?\b|copied|submit|send it to/i, reason)
    assert.doesNotMatch(text(out), /\/app\/|admin|19000|https?:/i, reason)
  }
})

test('the request paragraph is marked for one-click selection and shows a visible state', () => {
  const css = readFileSync(new URL('src/app/' + dir + '/product-guide.module.css', storefront), 'utf8')
  assert.match(css, /user-select:\s*all/)
  assert.match(css, /-webkit-user-select:\s*all/)
  assert.doesNotMatch(css, /user-select:\s*none|pointer-events:\s*none|content:\s*["']/, 'text must be real, selectable, not generated')
  assert.match(renderToStaticMarkup(h(Guide(), { reason: 'PRODUCT_REQUIRED' })), /class="[^"]*request[^"]*"/)
})

test('the guide imports nothing but its own styles and the JSX runtime', () => {
  const source = readFileSync(new URL('src/app/' + dir + '/product-guide.tsx', storefront), 'utf8')
  const imports = [...source.matchAll(/^import .* from '([^']+)'/gm)].map(match => match[1])
  assert.deepEqual(imports.sort(), ['./product-guide.module.css'])
  assert.match(source, /export default function ProductGuide/)
})

test('the browser spec carries the contract request table and the preview explanations verbatim', () => {
  const spec = readFileSync(new URL('./merchant-product-browser.js', import.meta.url), 'utf8')
  for (const reason of supported) assert.ok(spec.includes(`${reason}: '${table[reason]}'`), reason + ' request is in the browser spec')
  assert.ok(spec.includes(`const lead = '${lead}'`), 'lead line is in the browser spec')
  // The empty-preview explanations come from preview-catalog.tsx, the one place the wording is rendered from.
  const catalog = readFileSync(new URL('src/app/(preview)/onboarding/preview/preview-catalog.tsx', storefront), 'utf8')
  const explanations = [...catalog.matchAll(/^  ([A-Z_]+): '([^']+)',$/gm)]
  assert.ok(explanations.length >= 11, 'explanations found in preview-catalog.tsx')
  for (const [, reason, sentence] of explanations) if (reason !== 'PRICE_REQUIRED' && reason !== 'STOCK_REQUIRED') assert.ok(spec.includes(`${reason}: '${sentence}'`), reason + ' explanation is in the browser spec')
})

test('the browser spec expects the real missing-product page, not mere absence', () => {
  const spec = readFileSync(new URL('./merchant-product-browser.js', import.meta.url), 'utf8')
  const unavailable = readFileSync(new URL('src/app/store/product-unavailable.ts', storefront), 'utf8')
  for (const key of ['title', 'message', 'href', 'label']) {
    const value = unavailable.match(new RegExp(`${key}: "([^"]+)"`))?.[1]
    assert.ok(value && spec.includes(value), `product-unavailable ${key} "${value}" is asserted by the spec`)
  }
  const proxy = readFileSync(new URL('src/proxy.ts', storefront), 'utf8')
  assert.match(proxy, /status: 404/)
  assert.doesNotMatch(spec, /retailShows/, 'no boolean absence check remains')
  assert.match(spec, /not a confirmed 404/)
  assert.match(spec, /retailPublished\('desk-tray'/)
})
