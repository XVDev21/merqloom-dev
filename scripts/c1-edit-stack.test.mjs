// Offline checks for the staged browser stack. Nothing is started: these check the budget arithmetic, the stage order, the
// labelled argument lists and the browser recipe.
import assert from 'node:assert/strict'
import test from 'node:test'
import { assertStages, browserRecipe, labels, RUNTIME_ADMISSION_MIB, serviceArgs, stagePeak, stages, startOrder } from './c1-edit-stack.mjs'

const runtime = stages.find(stage => stage.name === 'runtime')

test('the runtime stage is exactly the approved 3200 MiB: 448 + 64 + 1024 + 128 + 512 + 1024', () => {
  assert.equal(stagePeak(runtime), 3200)
  assert.equal(RUNTIME_ADMISSION_MIB, 3200)
  assert.doesNotThrow(() => assertStages(stages, RUNTIME_ADMISSION_MIB))
  assert.throws(() => assertStages(stages, 3199), /over the 3199 MiB admission/, 'one MiB under the runtime peak is refused')
})

test('every stage fits the admission; the migrate-seed stage is 2500 + 448 + 64 = 3012', () => {
  const { peaks } = assertStages(stages, 3200)
  assert.equal(peaks.build, 2500)
  assert.equal(peaks['migrate-seed'], 3012)
  assert.equal(peaks.runtime, 3200)
})

test('the build worker and the migration runner never run in runtime', () => {
  assert.ok(!runtime.services.includes('builder'))
  assert.ok(!runtime.services.includes('runner'))
  assert.throws(() => assertStages([stages[0], stages[1], { name: 'runtime', services: ['builder', 'postgres'] }]), /must be stopped before runtime/)
})

test('a stage over the admission is refused, not trimmed', () => {
  assert.throws(() => assertStages(stages, 2048), /over the 2048 MiB admission/)
})

test('stages must run build, then migrate-seed, then runtime', () => {
  assert.throws(() => assertStages([stages[1], stages[0], runtime], 3200), /build, then migrate-seed, then runtime/)
})

test('dependencies start before their dependants inside runtime, and the browser last', () => {
  const order = startOrder(runtime)
  assert.ok(order.indexOf('postgres') < order.indexOf('medusa'))
  assert.ok(order.indexOf('redis') < order.indexOf('medusa'))
  assert.ok(order.indexOf('medusa') < order.indexOf('storefront'))
  assert.equal(order.at(-1), 'browser')
})

test('a stage naming an unknown service is refused', () => {
  assert.throws(() => stagePeak({ name: 'x', services: ['ghost'] }), /unknown service ghost/)
})

test('labels carry the namespace and the run id; malformed values are refused', () => {
  assert.deepEqual(labels('c1e-q', 'a1b2c3d4e5f60708'), ['merqloom.c1-edit=c1e-q', 'merqloom.c1-edit-run=a1b2c3d4e5f60708'])
  assert.throws(() => labels('c1e-q', 'not-hex'), /16 hex/)
  assert.throws(() => labels('bad', 'a1b2c3d4e5f60708'), /namespace/)
})

test('every runtime service gets an internal network, its memory cap, both labels and its image, in start order', () => {
  const images = { postgres: 'postgres:16-alpine', redis: 'redis:7-alpine', medusa: 'c1e-q:deps', issuer: 'c1e-q:built', storefront: 'c1e-q:deps', browser: 'c1e-q:browser' }
  const args = serviceArgs(runtime, { namespace: 'c1e-q', run: 'a1b2c3d4e5f60708', network: 'c1e-q-net', images })
  assert.equal(args.length, 6)
  for (const line of args) {
    assert.ok(line.includes('--network') && line.includes('c1e-q-net'))
    assert.ok(line.includes('--label') && line.includes('merqloom.c1-edit-run=a1b2c3d4e5f60708'))
    assert.equal(line[line.indexOf('--memory') + 1], line[line.indexOf('--memory-swap') + 1])
    assert.ok(line.indexOf('--memory') > 0)
  }
  assert.equal(args.at(-1).at(-1), 'c1e-q:browser')
  assert.ok(!args.some(line => line.some(entry => String(entry).includes('ports') || entry === '-p')), 'no published ports')
})

test('a missing pinned image is refused before any argument list is built', () => {
  assert.throws(() => serviceArgs(runtime, { namespace: 'c1e-q', run: 'a1b2c3d4e5f60708', network: 'n', images: {} }), /no pinned image/)
})

test('the browser recipe matches the project runners: deps image, Debian chromium, the pinned CLI, the system browser path', () => {
  const recipe = browserRecipe('c1e-q:deps')
  assert.ok(recipe.startsWith('FROM c1e-q:deps'))
  assert.ok(recipe.includes('@playwright/cli@0.1.24'))
  assert.ok(recipe.includes('/usr/bin/chromium'))
  assert.throws(() => browserRecipe('bad image; rm -rf /'), /looks wrong/)
})
