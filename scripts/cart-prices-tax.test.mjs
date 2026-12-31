// B2-Q: the tax fixture for the cart-prices phase (scripts/cart-prices-tax.mjs) and the --prices dispatch (scripts/dx-a-runner.mjs).
// Offline structure: no live stack, no database, no Docker.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { taxPasses } from './cart-prices-tax.mjs'

test('the tax fixture is two passes on the one PH region the cart uses, one tax-inclusive and one tax-exclusive', () => {
  const passes = taxPasses()
  assert.deepEqual(passes.map(pass => pass.is_tax_inclusive), [true, false])
  for (const pass of passes) {
    assert.equal(pass.region, 'ph', 'the cart is in the PH region; a second region for PH would conflict with bootstrap')
    assert.equal(pass.update.is_tax_inclusive, pass.is_tax_inclusive)
    assert.equal(pass.update.automatic_taxes, true)
  }
})

test('the tax fixture never touches commercial-bootstrap, and does not create regions', () => {
  const source = readFileSync(new URL('./cart-prices-tax.mjs', import.meta.url), 'utf8')
  assert.equal(source.includes('commercial-bootstrap'), false)
  assert.equal(/create-regions|createRegion/.test(source), false)
})

test('the --prices dispatch is an exact argv mode, takes the lock, runs the plan in order, and has no refusal left', () => {
  const dxa = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.ok(dxa.includes("const prices = args.length === 1 && args[0] === '--prices'"), 'the mode is an exact argv match')
  assert.ok(dxa.includes('!profile && !prices'), 'the usage check accepts --prices')
  assert.equal(dxa.includes('--prices is not enabled yet'), false, 'the refusal is removed')
  assert.ok(dxa.indexOf('mkdirSync(lock)') < dxa.indexOf('} else if (prices) {'), 'the prices branch runs under the lock')
  assert.ok(dxa.includes("await step(supplier ? 'supplier-db' : 'stack')"), 'the pinned stack dispatch line is unchanged')
  assert.ok(dxa.includes("const { runPlan } = await import('./cart-prices-runner.mjs')"), 'the plan is run by the runner module')
  assert.ok(dxa.includes('runPlan({ memory: () => sample()'), 'the memory report stays')
  assert.ok(dxa.includes("if (!verdict.ok) throw new Error('cart-prices phase did not pass"), 'a failed plan fails the run')
})
