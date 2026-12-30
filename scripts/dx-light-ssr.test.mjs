// DX-LIGHT addendum D, isolated: server render of the catalog controls with the real React and react-dom/server.
// No services, no browser, no preview. It shows what a no-script shopper receives and that nothing is hidden on first paint.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const storefront = path.join(root, 'apps', 'storefront')
const requireFromStorefront = createRequire(path.join(storefront, 'package.json'))
const ts = requireFromStorefront('typescript')
const React = requireFromStorefront('react')
const { renderToStaticMarkup } = requireFromStorefront('react-dom/server')

const stubs = {
  'next/link': props => React.createElement('a', { href: props.href, className: props.className, 'aria-label': props['aria-label'] }, props.children),
  '../components/action-icon': () => React.createElement('svg', { 'aria-hidden': 'true' }),
}
const cache = new Map()

// Each storefront module is transpiled to CommonJS and evaluated with the stubs above; the real React renders it.
function load(relative) {
  if (cache.has(relative)) return cache.get(relative)
  const file = path.join(storefront, 'src', 'app', 'store', relative)
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const module = { exports: {} }
  const local = name => {
    if (name === 'react') return React
    if (name === 'react/jsx-runtime') return requireFromStorefront('react/jsx-runtime')
    if (name.endsWith('.module.css')) return {}
    if (name.startsWith('./')) return load(name.slice(2) + (name.endsWith('.tsx') ? '' : '.tsx'))
    if (stubs[name]) return { default: stubs[name], __esModule: true }
    return {}
  }
  new Function('module', 'exports', 'require', compiled)(module, module.exports, local)
  cache.set(relative, module.exports)
  return module.exports
}

const actions = () => load('catalog-actions.tsx')
const favorites = () => load('catalog-favorites.tsx')
const product = { handle: 'desk-tray', title: 'Desk tray' }
const oneVariant = { handle: 'desk-tray', metadata: { source: 'direct' }, variants: [{ id: 'variant_1', manage_inventory: true, inventory_quantity: 5, calculated_price: { currency_code: 'php', calculated_amount: 1140 } }] }

test('with no script, a card renders a real POST form and a Save control that is disabled until it can work', () => {
  const decision = actions().quickAdd(oneVariant, 'php')
  const html = renderToStaticMarkup(React.createElement(actions().CatalogActions, { product, decision, chooseHref: '/store/desk-tray?page=2' }))
  assert.ok(html.includes('method="post"') && html.includes('action="/store/cart/action"'), 'post form to the cart action')
  assert.ok(html.includes('name="variant_id" value="variant_1"'), 'the one variant')
  assert.ok(html.includes('name="quantity" value="1"'), 'quantity one')
  assert.ok(html.includes('aria-label="Add to cart, Desk tray"'), 'name starts with the visible words')
  assert.ok(/<button[^>]*visibility:hidden[^>]*>[\s\S]*?Save<\/button>/.test(html), 'Save is hidden until it is usable, and keeps its place in the layout')
  assert.ok(!/<button[^>]*\sdisabled[\s>][^>]*>[\s\S]*?Save<\/button>/.test(html), 'a hidden control is not a disabled one')
})

test('with no script, several finishes render a link to the catalog-preserved href and no form', () => {
  const decision = actions().quickAdd({ ...oneVariant, variants: [...oneVariant.variants, { id: 'variant_2', manage_inventory: true, inventory_quantity: 2, calculated_price: { currency_code: 'php', calculated_amount: 1140 } }] }, 'php')
  const html = renderToStaticMarkup(React.createElement(actions().CatalogActions, { product, decision, chooseHref: '/store/desk-tray?page=2' }))
  assert.ok(html.includes('href="/store/desk-tray?page=2"'), 'keeps the catalog filter context')
  assert.ok(html.includes('aria-label="Choose finish, Desk tray"'))
  assert.ok(!html.includes('<form'), 'a link, not a form, so no write')
})

test('the saved filter is hidden and announces nothing before the list is ready', () => {
  const html = renderToStaticMarkup(React.createElement(favorites().SavedFilter, { pageHandles: ['desk-tray'] }))
  assert.ok(/<button[^>]*visibility:hidden/.test(html), 'hidden until ready, so a failed hydration leaves no dead control')
  assert.ok(!html.includes('Showing'), 'no count before ready')
})

test('cards are never hidden on first paint: the default filter is off', () => {
  const html = renderToStaticMarkup(React.createElement(favorites().SavedProvider, null, React.createElement(favorites().SavedSlot, { handle: 'desk-tray' }, React.createElement('span', null, 'card'))))
  assert.ok(html.includes('<li data-handle="desk-tray">'), 'shown')
  assert.ok(!html.includes('hidden'), 'no hidden attribute on first paint')
})

test('the quick-add button holds its icon beside the label, so no control has neither', () => {
  const decision = actions().quickAdd(oneVariant, 'php')
  const html = renderToStaticMarkup(React.createElement(actions().CatalogActions, { product, decision, chooseHref: '/store/desk-tray' }))
  const button = /<button[^>]*>([\s\S]*?)<\/button>/.exec(html)
  assert.ok(button, 'a quick-add button renders')
  assert.ok(button[1].includes('<svg'), 'the icon is inside the button')
  assert.ok(button[1].includes('Add to cart'), 'the label is inside the button')
})
