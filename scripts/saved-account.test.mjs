// B1-O (Opus): saved items follow the account when signed in, and stay "Saved on this device" when signed out.
// Offline: the pure helpers in catalog-favorites.tsx and account/saved/request.ts are transpiled and evaluated here.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const store = path.join(root, 'apps', 'storefront', 'src', 'app', 'store')
const ts = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('typescript')
const reactStub = { jsx() {}, jsxs() {}, Fragment: null, createContext: () => ({ Provider() {} }), useContext: () => ({}), useState: v => [v, () => {}], useEffect() {} }
function load(file) {
  const compiled = ts.transpileModule(readFileSync(path.join(store, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText
  const module = { exports: {} }
  new Function('module', 'exports', 'require', compiled)(module, module.exports, name => (name === 'react' || name === 'react/jsx-runtime' ? reactStub : {}))
  return module.exports
}
const favorites = load('catalog-favorites.tsx')
const { parseSavedRequest } = load('account/saved/request.ts')

test('the label says where the list lives', () => {
  assert.equal(favorites.modeLabel('device'), 'Saved on this device.')
  assert.equal(favorites.modeLabel('account'), 'Saved to your account.')
})

test('the first request merges a non-empty device list once, or only reads', () => {
  assert.deepEqual(favorites.firstRequest(['mug']), { action: 'merge', handles: ['mug'] })
  assert.deepEqual(favorites.firstRequest([]), { action: 'read' })
})

test('a toggle on the account list removes a saved handle or merges a new one', () => {
  assert.deepEqual(favorites.toggleRequest(['mug'], 'mug'), { action: 'remove', handle: 'mug' })
  assert.deepEqual(favorites.toggleRequest(['mug'], 'tote'), { action: 'merge', handles: ['tote'] })
})

test('only a clean list of handles is read as the account list', () => {
  assert.deepEqual(favorites.accountList({ saved: ['a', 'b-2'] }), ['a', 'b-2'])
  for (const body of [null, {}, { saved: 'a' }, { saved: ['A B'] }, { saved: [1] }]) assert.equal(favorites.accountList(body), null)
})

test('the saved route accepts exactly read, merge and remove', () => {
  assert.deepEqual(parseSavedRequest({ action: 'read' }), { purpose: 'saved' })
  assert.deepEqual(parseSavedRequest({ action: 'merge', handles: ['a', 'a', 'b'] }), { purpose: 'saved-merge', handles: ['a', 'b'] })
  assert.deepEqual(parseSavedRequest({ action: 'remove', handle: 'a' }), { purpose: 'saved-remove', handle: 'a' })
  for (const raw of [null, [], { action: 'read', extra: 1 }, { action: 'merge', handles: [] }, { action: 'merge', handles: ['Bad'] },
    { action: 'merge', handles: Array.from({ length: 201 }, (_, i) => 'h' + i) }, { action: 'remove' }, { action: 'delete' }, { action: 'read', email: 'x' }])
    assert.equal(parseSavedRequest(raw), null)
})

test('signed in, the device list is cleared only after the account answers, and the account list is never written to storage', () => {
  const source = readFileSync(path.join(store, 'catalog-favorites.tsx'), 'utf8')
  assert.match(source, /if \(answer\.kind === "list"\) \{\s*\/\/[^\n]*\n\s*try \{ window\.localStorage\.removeItem\(storageKey\)/)
  assert.match(source, /if \(modeRef\.current === "device"\) return setSaved\(current => nextSavedState\(current, product, writeStored\)\)/)
  assert.match(source, /const onStorage = \(\) => \{ if \(modeRef\.current === "device"\) setSaved\(readSaved\(\)\) \}/)
})

test('review fixes: controls wait for the first answer, a restored page asks again, writes are queued, and a sign-out elsewhere falls back to the device', () => {
  const source = readFileSync(path.join(store, 'catalog-favorites.tsx'), 'utf8')
  // ready is set only inside the first answer's handler.
  assert.doesNotMatch(source, /setSaved\(device\); setReady\(true\)/)
  assert.match(source, /setReady\(false\); confirmed\.current = \[\]; setMode\("device"\); setSaved\(\[\]\)\s*start\(\)/)
  assert.match(source, /queue\.current = queue\.current\.then\(/)
  assert.match(source, /toggleRequest\(confirmed\.current, product\)/)
  assert.match(source, /if \(answer\.kind === "failed"\) answer = await post\(\{ action: "read" \}\)/)
  assert.match(source, /if \(answer\.kind === "device"\) \{ confirmed\.current = \[\]; setMode\("device"\)/)
})

test('an answer is read as list, device (404) or failed', async () => {
  const response = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body })
  assert.deepEqual(await favorites.readAnswer(response(200, { saved: ['a'] })), { kind: 'list', list: ['a'] })
  assert.deepEqual(await favorites.readAnswer(response(404, {})), { kind: 'device' })
  assert.deepEqual(await favorites.readAnswer(response(503, {})), { kind: 'failed' })
  assert.deepEqual(await favorites.readAnswer(response(200, { saved: ['Bad'] })), { kind: 'failed' })
})

test('the storefront route is same-origin, JSON only, capped, private, and refuses a signed-out caller as device', () => {
  const route = readFileSync(path.join(store, 'account', 'saved', 'route.ts'), 'utf8')
  assert.match(route, /sameOrigin\(request\)/)
  assert.match(route, /application\/json/)
  assert.match(route, /text\.length > limit/)
  assert.match(route, /const limit = 32 \* 1024/)
  assert.match(route, /const batch = 25/)
  // 200 of the longest handles fit the storefront body limit.
  assert.ok(JSON.stringify({ action: 'merge', handles: Array.from({ length: 200 }, () => 'x'.repeat(128)) }).length <= 32 * 1024)
  assert.match(route, /answer\(404, \{ code: 'DEVICE' \}\)/)
  assert.match(route, /'Cache-Control': PRIVATE_CACHE/)
  assert.doesNotMatch(route, /^export (?:function|const) (?!POST)/m)
})
