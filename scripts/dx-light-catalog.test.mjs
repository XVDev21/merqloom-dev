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

function load() {
  const compiled = ts.transpileModule(readFileSync(source, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const module = { exports: {} }
  const requireStub = name => {
    if (name === 'react/jsx-runtime' || name === 'react') return { jsx() {}, jsxs() {}, Fragment: null, useState() { return [] }, useEffect() {} }
    throw new Error(`unexpected import in the helper: ${name}`)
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
