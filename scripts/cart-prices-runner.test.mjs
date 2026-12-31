// B2-Q: the cart-prices runner plan (scripts/cart-prices-runner.mjs), offline: order, skipping after a failed prerequisite, the
// always-run cleanup, the verified cleanup and the memory report. Written before the module.
import assert from 'node:assert/strict'
import test from 'node:test'
import { checkStepOrder } from './cart-prices-order.mjs'
import { planSteps, runPlan } from './cart-prices-runner.mjs'

const allOk = () => Object.fromEntries(planSteps().map(name => [name, async () => ({ ok: true, journeys: {} })]))

test('the plan is the agreed order', () => {
  assert.equal(checkStepOrder(planSteps()), null)
})

test('a failed db-1 skips the steps that depend on it, and cleanup still runs', async () => {
  const steps = allOk()
  steps['db-1'] = async () => { throw new Error('reprice refused') }
  const verdict = await runPlan({ steps, cleanup: async () => ({ ok: true, left: [] }), memory: () => ({ swapOut: 0 }) })
  const run = Object.fromEntries(verdict.steps.map(item => [item.step, item.status]))
  assert.equal(run['db-1'], 'failed')
  assert.equal(run['browser-2a'], 'skipped')
  assert.equal(run.cleanup, 'ok')
  assert.equal(verdict.ok, false)
})

test('each journey is reported on its own, from the browser steps', async () => {
  const steps = allOk()
  steps['browser-2a'] = async () => ({ ok: false, journeys: { A: { ok: true, findings: [] }, B: { ok: false, findings: ['B: got /store/cart'] }, D: { ok: true, findings: [] } } })
  steps['browser-2b'] = async () => ({ ok: true, journeys: { C: { ok: true, findings: [] } } })
  const verdict = await runPlan({ steps, cleanup: async () => ({ ok: true, left: [] }), memory: () => ({ swapOut: 0 }) })
  assert.equal(verdict.journeys.A.ok, true)
  assert.equal(verdict.journeys.B.ok, false)
  assert.equal(verdict.journeys.D.ok, true)
  assert.equal(verdict.journeys.C.ok, true)
})

test('cleanup is verified: a left-over created id fails the run and is named', async () => {
  const verdict = await runPlan({ steps: allOk(), cleanup: async () => ({ ok: false, left: ['li_fresh'] }), memory: () => ({ swapOut: 0 }) })
  assert.equal(verdict.cleanup.ok, false)
  assert.deepEqual(verdict.cleanup.left, ['li_fresh'])
  assert.equal(verdict.ok, false)
})

test('the memory report is taken before and after the run', async () => {
  const samples = [{ swapOut: 0 }, { swapOut: 4 }]
  const verdict = await runPlan({ steps: allOk(), cleanup: async () => ({ ok: true, left: [] }), memory: () => samples.shift() })
  assert.deepEqual(verdict.memory, { before: { swapOut: 0 }, after: { swapOut: 4 } })
})

test('a clean run is ok only when every step, every journey and the cleanup pass', async () => {
  const verdict = await runPlan({ steps: allOk(), cleanup: async () => ({ ok: true, left: [] }), memory: () => ({ swapOut: 0 }) })
  assert.equal(verdict.ok, true)
})

test('a step that throws is failed, and its dependants are skipped, not run', async () => {
  const ran = []
  const steps = allOk()
  steps['db-1'] = async () => { ran.push('db-1'); throw new Error('boom') }
  for (const name of ['browser-2a', 'db-1b', 'browser-2b', 'db-2']) steps[name] = async () => { ran.push(name); return { ok: true, journeys: {} } }
  const verdict = await runPlan({ steps, cleanup: async () => ({ ok: true, left: [] }), memory: () => ({ swapOut: 0 }) })
  assert.deepEqual(ran, ['db-1'], 'nothing after the throw runs')
  assert.equal(verdict.steps.find(step => step.step === 'db-1').status, 'failed')
  assert.equal(verdict.steps.find(step => step.step === 'db-1').error, 'boom')
  assert.equal(verdict.ok, false)
})
