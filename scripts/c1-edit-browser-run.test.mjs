// Offline checks for the browser step's wiring: the composed source parses, the phase and run id are checked, and a result
// without steps is refused. No browser runs here.
import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { browserSource, checkResult, phases } from './c1-edit-browser-run.mjs'

const body = 'async page => {\n  const { phase } = globalThis.QA\n  /* @wire */\n  return { steps: [], problems: [] }\n}'

test('the composed source is one expression: playwright-cli run-code compiles it as (source), so it must parse that way', () => {
  const source = browserSource(body, { phase: 'edit', run: 'run-1' })
  assert.ok(!source.includes('/* @wire */'))
  assert.ok(source.includes('globalThis.QA = {"phase":"edit","run":"run-1"}'), 'QA is set inside the function, per phase')
  // The runner evaluates "(" + file + ")" in a vm: a leading statement makes that a SyntaxError. Compile exactly that form.
  assert.doesNotThrow(() => new vm.Script('(' + source + ')'))
  const fn = new vm.Script('(' + source + ')').runInNewContext({ globalThis: {} })
  assert.equal(typeof fn, 'function')
})

test('an unknown phase or a bad run id is refused before any source is built', () => {
  assert.throws(() => browserSource(body, { phase: 'stock', run: 'run-1' }), /unknown phase stock/)
  assert.throws(() => browserSource(body, { phase: 'edit', run: 'run 1; rm' }), /short plain token/)
  assert.throws(() => browserSource(body, { phase: 'edit', run: '' }), /short plain token/)
})

test('before is a declared phase, and the phase list matches the agreed order', () => {
  assert.equal(phases[0], 'before')
  assert.ok(phases.includes('unknown-resolved') && phases.includes('read-failed'))
})

test('every declared phase builds', () => {
  for (const phase of phases) assert.doesNotThrow(() => browserSource(body, { phase, run: 'r' }))
})

test('a result with steps reports counts and the failed titles; an empty one is refused', () => {
  const summary = checkResult({ steps: [{ title: 'a', pass: true }, { title: 'b', pass: false }], problems: ['console on x: y'] })
  assert.deepEqual(summary, { steps: 2, failed: ['b'], problems: 1 })
  assert.throws(() => checkResult({ steps: [], problems: [] }), /no steps ran/)
  assert.throws(() => checkResult({ steps: [{ title: 'a' }], problems: [] }), /boolean pass/)
  assert.throws(() => checkResult({ problems: [] }), /must carry steps and problems/)
})

test('the stock check passes at the seeded levels and refuses short, missing and capped variants', async () => {
  const { assertStock } = await import('./c1-edit-browser-run.mjs')
  assert.deepEqual(assertStock([{ sku: 'MQ-DIRECT-TRAY', available: 12 }, { sku: 'MQ-DIRECT-TRAY-WALNUT', available: 6 }],
    ['MQ-DIRECT-TRAY', 'MQ-DIRECT-TRAY-WALNUT']), { 'MQ-DIRECT-TRAY': 12, 'MQ-DIRECT-TRAY-WALNUT': 6 })
  assert.throws(() => assertStock([{ sku: 'A', available: 4 }], ['A']), /has 4 available, needs at least 5/)
  assert.throws(() => assertStock([], ['A']), /no inventory level/)
  assert.throws(() => assertStock([{ sku: 'A', available: 999 }], ['A']), /must be under 999/)
})
