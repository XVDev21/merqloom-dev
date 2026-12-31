// DX-LIGHT addendum A, catalog: device-local favourites. Lane Q. Offline: the pure helpers in store/catalog-favorites.tsx are
// transpiled and evaluated here. No browser, no backend, no storage access beyond the strings passed in.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const source = path.join(root, 'apps', 'storefront', 'src', 'app', 'store', 'catalog-favorites.tsx')
// Resolved from the storefront's own dependencies, as the C5b test resolves pg.
const ts = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('typescript')

// Only what the modules call at load time or in pure helpers. Components are never rendered here.
const reactStub = { jsx() {}, jsxs() {}, Fragment: null, createContext: () => ({ Provider() {} }), useContext: () => ({}), useState: v => [v, () => {}], useEffect() {} }

function load() {
  const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const module = { exports: {} }
  const requireStub = name => {
    if (name === 'react/jsx-runtime' || name === 'react') return reactStub
    // Other imports (icon component, CSS module, next/link) are not rendered by these logic tests.
    return {}
  }
  new Function('module', 'exports', 'require', compiled)(module, module.exports, requireStub)
  return module.exports
}

const { parseSaved, toggleSaved, serializeSaved, savedLimit } = load()

test('storage that is missing or not JSON gives an empty saved list, never an error', () => {
  assert.deepEqual(parseSaved(null), [])
  assert.deepEqual(parseSaved('not json'), [])
  assert.deepEqual(parseSaved('{"desk-tray":true}'), [])
})

test('only valid store handles survive, each once, in the order saved', () => {
  assert.deepEqual(parseSaved('["desk-tray","desk-tray","Bad Handle","felt-desk-mat","../x"]'), ['desk-tray', 'felt-desk-mat'])
})

test('the saved list is capped, so a corrupted store cannot grow without limit', () => {
  const many = Array.from({ length: savedLimit + 50 }, (_, index) => `item-${index}`)
  assert.equal(parseSaved(JSON.stringify(many)).length, savedLimit)
})

test('toggling adds a handle that is absent and removes one that is present', () => {
  assert.deepEqual(toggleSaved([], 'desk-tray'), ['desk-tray'])
  assert.deepEqual(toggleSaved(['desk-tray'], 'desk-tray'), [])
  assert.deepEqual(toggleSaved(['desk-tray', 'felt-desk-mat'], 'desk-tray'), ['felt-desk-mat'])
})

test('toggling an invalid handle changes nothing', () => {
  assert.deepEqual(toggleSaved(['desk-tray'], 'Not A Handle'), ['desk-tray'])
})

test('serialising and parsing back gives the same list', () => {
  const list = ['desk-tray', 'felt-desk-mat']
  assert.deepEqual(parseSaved(serializeSaved(list)), list)
})

// Addendum B: quick add, from the list data only. The decision is computed on the server and only the outcome reaches the client.
function loadWith(relative) {
  const file = path.join(root, 'apps', 'storefront', 'src', 'app', 'store', relative)
  const compiled = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const module = { exports: {} }
  const stub = name => (name === 'react' || name === 'react/jsx-runtime' ? reactStub : {})
  new Function('module', 'exports', 'require', compiled)(module, module.exports, stub)
  return module.exports
}

const { quickAdd } = loadWith('catalog-actions.tsx')
const { visibleCards } = loadWith('catalog-favorites.tsx')
const priced = { currency_code: 'php', calculated_amount: 1140 }
const tray = (over = {}) => ({ id: 'variant_1', title: 'Natural', manage_inventory: true, inventory_quantity: 5, calculated_price: priced, ...over })
const direct = variants => ({ handle: 'desk-tray', metadata: { source: 'direct' }, variants })

test('a direct product with one available, priced variant offers add for that variant only', () => {
  assert.deepEqual(quickAdd(direct([tray()]), 'php'), { mode: 'add', variantId: 'variant_1' })
})

test('no add for unavailable data: zero stock, unmanaged, unknown or malformed stock, or a missing or other-currency price', () => {
  const refused = [
    tray({ inventory_quantity: 0 }), tray({ manage_inventory: false }), tray({ inventory_quantity: undefined }),
    tray({ inventory_quantity: '3' }), tray({ calculated_price: null }), tray({ calculated_price: { currency_code: 'usd', calculated_amount: 20 } }),
  ]
  for (const variant of refused) assert.deepEqual(quickAdd(direct([variant]), 'php'), { mode: 'none' })
})

test('several finishes are never chosen for the shopper: the card links to the product to choose one', () => {
  assert.deepEqual(quickAdd(direct([tray(), tray({ id: 'variant_2', title: 'Walnut' })]), 'php'), { mode: 'choose' })
})

test('a product with no variants, or a supplier product, offers no add from the list', () => {
  assert.deepEqual(quickAdd(direct([]), 'php'), { mode: 'none' })
  assert.deepEqual(quickAdd({ handle: 'supplier-tray', metadata: { source: 'supplier' }, variants: [tray()] }, 'php'), { mode: 'none' })
})

test('the decision reads the list data without changing it', () => {
  const product = direct([tray()])
  const before = JSON.stringify(product)
  quickAdd(product, 'php')
  assert.equal(JSON.stringify(product), before)
})

test('the saved filter shows only the saved cards of this page, in page order, and none when nothing is saved', () => {
  const page = ['desk-tray', 'felt-desk-mat', 'cable-clip']
  assert.deepEqual(visibleCards(page, ['cable-clip', 'desk-tray'], true), ['desk-tray', 'cable-clip'])
  assert.deepEqual(visibleCards(page, [], true), [])
  assert.deepEqual(visibleCards(page, ['cable-clip'], false), page, 'off shows every card')
})

test('the list request asks for the variant inventory pair, and the detail request is unchanged', () => {
  const source = readFileSync(path.join(root, 'apps', 'storefront', 'src', 'app', 'store', 'catalog.ts'), 'utf8')
  const priceFields = /const priceFields = "([^"]+)"/.exec(source)?.[1] ?? ''
  assert.ok(priceFields.includes('variants.manage_inventory'), 'manage_inventory is requested')
  assert.ok(priceFields.includes('variants.inventory_quantity'), 'inventory_quantity is requested')
  assert.ok(priceFields.includes('*variants.calculated_price'), 'the price field is still requested')
})

// Review findings on 3f071f6: double submit, accessible names, filter-preserving link, filtered status.
const storeFile = name => readFileSync(path.join(root, 'apps', 'storefront', 'src', 'app', 'store', name), 'utf8')

test('quick add blocks a second send while preserving focus and resets on history restoration', () => {
  const form = storeFile('quick-add-form.tsx')
  const hook = storeFile('add-to-cart.tsx')
  assert.match(form, /onSubmit=\{add.onSubmit\}/)
  assert.match(form, /aria-disabled=\{add.busy/)
  assert.match(hook, /if \(sending.current\) return/)
  assert.match(hook, /pageshow/)
  assert.match(hook, /\.persisted/)
  assert.ok(form.includes('Adding…'))
})

test('each accessible name starts with the visible words, for quick add, choose finish and save', () => {
  assert.ok(storeFile('quick-add-form.tsx').includes('`Add to cart, ${title}`'), 'idle name starts with the visible words')
  assert.ok(storeFile('catalog-actions.tsx').includes('aria-label={`Choose finish, ${title}`}'))
  const favorites = storeFile('catalog-favorites.tsx')
  assert.ok(favorites.includes('aria-label={`Save ${title}`}'), 'save name starts with the visible word')
  assert.ok(/<ActionIcon name=\{on \? "heart-filled" : "heart"\} \/>Save\n/.test(favorites), 'the visible word stays "Save"')
})

test('the choose finish link keeps the catalog filter context, the same href as the card link', () => {
  assert.ok(storeFile('page.tsx').includes('chooseHref={catalogHref(filters, "/" + encodeURIComponent(product.handle))}'))
  assert.ok(!storeFile('catalog-actions.tsx').includes('href={`/store/${'), 'no bare product href')
})

test('the saved filter states how many of this page are shown', () => {
  const favorites = storeFile('catalog-favorites.tsx')
  // B1: the count is followed by where the list lives (Saved on this device / Saved to your account).
  assert.ok(favorites.includes('`Showing ${shown.length} of ${pageHandles.length} products on this page. ${modeLabel(mode)}`'))
  assert.ok(favorites.includes('styles.savedCount'), 'the filtered count uses the muted status class')
  assert.ok(/role="status"/.test(favorites) && !/\{active && <p/.test(favorites), 'the live region is always mounted, not conditionally inserted')
})

// Review on 48b8b7d: storage refusing writes must not undo the toggle. The provider owns the list; storage is best effort.
test('a refused write still toggles the saved list for this view', () => {
  const { nextSavedState } = load()
  const refused = () => { throw new Error('quota') }
  assert.deepEqual(nextSavedState([], 'desk-tray', refused), ['desk-tray'])
  assert.deepEqual(nextSavedState(['desk-tray'], 'desk-tray', refused), [])
})

test('a successful write stores the toggled list', () => {
  const { nextSavedState } = load()
  const written = []
  assert.deepEqual(nextSavedState(['desk-tray'], 'felt-desk-mat', value => written.push(value)), ['desk-tray', 'felt-desk-mat'])
  assert.deepEqual(written, ['["desk-tray","felt-desk-mat"]'])
})

// Addendum G: the Saved control's accessible name is its visible label, so a voice user hears what is seen.
test('the saved filter has no aria-label that differs from its visible text', () => {
  const favorites = storeFile('catalog-favorites.tsx')
  const filter = /<button[^>]*className=\{styles\.savedFilter\}[^>]*>([\s\S]*?)<\/button>/.exec(favorites)
  assert.ok(filter, 'the saved filter button exists')
  assert.ok(!/aria-label=/.test(filter[0]), 'no aria-label overrides the visible "Saved on this page"')
  assert.ok(filter[1].includes('Saved on this page'))
})
