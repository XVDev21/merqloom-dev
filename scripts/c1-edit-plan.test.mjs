// Offline checks for the lifecycle plan. The defect this guards: an inspect tuple carried the expected state in the flag
// slot, so the step checked an empty expectation and could not fail for the right reason.
import assert from 'node:assert/strict'
import test from 'node:test'
import { plan, validatePlan } from './c1-edit-runner.mjs'

test('the shipped plan validates', () => {
  assert.equal(validatePlan(plan), plan)
})

test('every inspect step names a yes or no flag and an expected state', () => {
  for (const [name, ...args] of plan.filter(entry => entry[0] === 'inspect')) {
    assert.equal(args.length, 2, `inspect takes flag and expected state: ${JSON.stringify([name, ...args])}`)
    assert.ok(['yes', 'no'].includes(args[0]), `the flag is yes or no: ${args[0]}`)
    assert.ok(['absent', 'complete', 'incomplete'].includes(args[1]), `the expected state is named: ${args[1]}`)
  }
})

test('the 0332740 defect is refused: an inspect tuple with the state in the flag slot', () => {
  assert.throws(() => validatePlan([['inspect', 'absent']]), /expects 2 argument\(s\), got 1/)
  assert.throws(() => validatePlan([['inspect', 'absent', '']]), /argument 1 must be one of yes, no, got absent/)
})

test('unknown steps, wrong counts and wrong values are refused with the entry index', () => {
  assert.throws(() => validatePlan([['prepare'], ['teardown']]), /entry 1: unknown step teardown/)
  assert.throws(() => validatePlan([['migrate']]), /\(migrate\): expects 1 argument\(s\), got 0/)
  assert.throws(() => validatePlan([['boot', 'yes', 'maybe']]), /argument 2 must be one of refused, runs/)
  assert.throws(() => validatePlan([['prepare', 'extra']]), /\(prepare\): expects 0 argument\(s\), got 1/)
})

test('importing the runner starts nothing: the plan and the validator are plain exports', () => {
  assert.equal(typeof validatePlan, 'function')
  assert.ok(Array.isArray(plan) && plan.length > 0)
})

test('the sequence is exactly the 30 checks of the private run 3 plan', () => {
  assert.equal(plan.length, 30)
})

test('LD2 is split: schema-only succeeds, full refuses, flag-off full succeeds, all on the incomplete state', () => {
  const at = plan.findIndex(entry => entry[0] === 'dropfence')
  assert.ok(at >= 0, 'the fence is dropped before LD2')
  assert.deepEqual(plan.slice(at + 1, at + 6), [
    ['migrate-schema', 'yes', 'ok'],
    ['migrate-schema', 'yes', 'refused'],
    ['migrate-full', 'yes', 'refused'],
    ['migrate-full', 'no', 'ok'],
    ['inspect', 'no', 'incomplete'],
  ])
})

test('ordinary migrations are still the full command, not the schema-only one', () => {
  const full = plan.filter(entry => entry[0] === 'migrate').length
  assert.ok(full >= 5, `ordinary migrate steps remain: ${full}`)
  assert.equal(plan.filter(entry => entry[0] === 'migrate-schema').length, 2, 'the schema-only step appears only in LD2')
})
