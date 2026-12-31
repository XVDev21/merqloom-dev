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

test('the --prices dispatch is declared, usage lists it, and it refuses before any lock or Docker step until it is built', () => {
  const dxa = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.ok(dxa.includes("const prices = args.length === 1 && args[0] === '--prices'"), 'the mode is an exact argv match')
  assert.ok(dxa.includes('!profile && !prices'), 'the usage check accepts --prices')
  assert.ok(dxa.includes("if (prices) throw new Error('--prices is not enabled yet"), 'it refuses explicitly')
  const refuse = dxa.indexOf("if (prices) throw new Error('--prices is not enabled yet")
  assert.ok(refuse > dxa.indexOf("if (args.length && !before"), 'the refusal comes after the usage check')
  assert.ok(refuse < dxa.indexOf("mkdirSync(lock)"), 'the refusal comes before the lock is taken')
  assert.ok(dxa.includes("await step(supplier ? 'supplier-db' : 'stack')"), 'the pinned stack dispatch line is unchanged')
})
