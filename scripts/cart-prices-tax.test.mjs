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
  assert.ok(dxa.includes("await step(supplier ? 'supplier-db' : redirect ? 'supplier-redirect-stack' : 'stack')"), 'the pinned stack dispatch line is unchanged for every other mode')
  assert.ok(dxa.includes("const { runPlan } = await import('./cart-prices-runner.mjs')"), 'the plan is run by the runner module')
  assert.ok(dxa.includes('runPlan({ memory: () => sample()'), 'the memory report stays')
  assert.ok(dxa.includes("if (!verdict.ok) throw new Error('cart-prices phase did not pass"), 'a failed plan fails the run')
})

test('the --prices branch declares no worker binding of its own (the module-level worker is in scope)', () => {
  const dxa = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  const branch = dxa.slice(dxa.indexOf('} else if (prices) {'), dxa.indexOf('} else if (supplier) {'))
  assert.ok(branch.length > 0)
  assert.equal(/const\s+worker\b/.test(branch), false, 'no inner worker declaration')
  assert.equal(dxa.includes('const worker = worker'), false, 'the self-shadowing line is gone')
})

test('a failing DB step is a failed step, not a lost line: the runner catches the non-zero exit', () => {
  const dxa = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.ok(dxa.includes("catch { return { ok:false, error:`step ${name} exited non-zero` } }"))
  assert.ok(dxa.includes("catch { return { ok:false, error:`step ${name} printed no result` } }"))
})

test('the step entry always exits 0, so its JSON line reaches the runner', () => {
  const step = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.equal(step.includes('process.exitCode'), false)
})

test('the browser phases receive the stack currency from the state file, not a constant', () => {
  const dxa = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.ok(dxa.includes("pricesPhase('browser-2a', { handle:state.handle, title:state.title, currency:state.currency"))
  assert.ok(dxa.includes("pricesPhase('browser-2b', { handle:state.handle, currency:state.currency"))
  const cli = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.equal(/'usd'/.test(cli), false, 'the CLI entry has no hard-coded usd')
  assert.ok(cli.includes("where rc.iso_2 = 'ph'"), 'the PH region is found by country')
  assert.ok(cli.includes('if (!found.ok) return found'), 'a missing PH region is a clear answer')
})

test('the counts read the module link tables with cart_id and deleted_at, and the tax calculated price comes from the store listing', () => {
  const step = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.ok(step.includes('select count(*)::int as n from cart_payment_collection where cart_id = $1 and deleted_at is null'))
  assert.ok(step.includes('select count(*)::int as n from order_cart where cart_id = $1 and deleted_at is null'))
  assert.equal(/from payment_collection where|from "order" where/.test(step), false, 'no count on a table without cart_id')
  assert.ok(step.includes("calculated: async () => {"))
  assert.ok(step.includes("new URLSearchParams({ id: state.productId, region_id: regionUsd.id, limit: '1', fields: listingFields })"))
  assert.equal(/adminGet\(`\/admin\/products\/\$\{state\.productId\}\/variants\/\$\{state\.variantId\}\?fields=calculated_price/.test(step), false, 'no admin read for the calculated price')
})

test('the buyer cart is found by its line created after the recorded database time, not by its customer', () => {
  const step = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.ok(step.includes("select now()::text as since"), 'db-0 records the database time')
  assert.ok(step.includes('where li.variant_id = $1 and li.deleted_at is null and c.deleted_at is null and c.created_at >= $2::timestamptz'))
  assert.ok(step.includes('lineCartOf(await cartRowsOf(db, partial), buyerEmail)'), 'db-1 uses the line rule')
  assert.ok(step.includes('const found = lineCartOf(await cartRowsOf(db, state), buyerEmail)'), 'cartOf uses the line rule')
  assert.equal(/customer_id = \$1/.test(step), false, 'no lookup of the cart by its customer')
})

test('db-1b persists afterD into the marks (db-1 before kept), and db-2 refuses a missing mark before reading it', () => {
  const step = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.ok(step.includes("writeSecret(marksPath, { ...read(marksPath), afterD })"), 'db-1b merges afterD into the marks')
  assert.ok(step.includes('const missing = marksError(marks)\n      if (missing) return { ok: false, error: missing }'), 'db-2 checks both marks first')
  assert.ok(step.indexOf('marksError(marks)') < step.indexOf("const cartId = await cartOf(db, state)"), 'the check is before any mark is read')
})

test('journey A reads the rendered text of each cart line, with the product title and normalised spaces', () => {
  const spec = readFileSync(new URL('./cart-prices-browser.js', import.meta.url), 'utf8')
  assert.ok(spec.includes("surface.locator('li').evaluateAll(items => items.map(item => item.innerText))"))
  assert.ok(spec.includes("const norm = text => String(text).replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim()"))
  assert.ok(spec.includes('!changed.includes(norm(title))') || spec.includes('!changed.includes(norm(title))'.replace('!', '')) || spec.includes("changed.includes(norm(title))"))
  assert.equal(spec.includes('surface.content()'), false, 'journey A no longer matches the serialised HTML')
  const dxa = readFileSync(new URL('./dx-a-runner.mjs', import.meta.url), 'utf8')
  assert.ok(dxa.includes("pricesPhase('browser-2a', { handle:state.handle, title:state.title,"))
})

import { originalPreference, preferenceMatches, preferenceQuery } from './cart-prices-tax.mjs'

test('the original tax flag: an existing row is kept as its flag, no row is recorded as not set (null)', () => {
  assert.deepEqual(originalPreference([{ id: 'prpref_1', is_tax_inclusive: true }]), { exists: true, id: 'prpref_1', is_tax_inclusive: true })
  assert.deepEqual(originalPreference([{ id: 'prpref_2', is_tax_inclusive: false }]), { exists: true, id: 'prpref_2', is_tax_inclusive: false })
  assert.deepEqual(originalPreference([]), { exists: false, is_tax_inclusive: null })
  assert.equal(originalPreference([{ id: 'a', is_tax_inclusive: true }, { id: 'b', is_tax_inclusive: false }]).ok, false)
})

test('the restore check: a null original means no live row remains; an existing one means the same flag', () => {
  assert.deepEqual(preferenceMatches([], { exists: false, is_tax_inclusive: null }), { ok: true, error: null })
  assert.equal(preferenceMatches([{ id: 'p', is_tax_inclusive: true }], { exists: false, is_tax_inclusive: null }).ok, false)
  assert.deepEqual(preferenceMatches([{ id: 'p', is_tax_inclusive: false }], { exists: true, id: 'p', is_tax_inclusive: false }), { ok: true, error: null })
  assert.equal(preferenceMatches([{ id: 'p', is_tax_inclusive: true }], { exists: true, id: 'p', is_tax_inclusive: false }).ok, false)
  assert.equal(preferenceMatches([], { exists: true, id: 'p', is_tax_inclusive: false }).ok, false, 'the row must still be there')
  assert.equal(preferenceMatches([], undefined).ok, false)
})

test('the preference is read from price_preference by region id, never from the region table', () => {
  assert.equal(preferenceQuery, "select id, is_tax_inclusive from price_preference where attribute = 'region_id' and value = $1 and deleted_at is null")
  const step = readFileSync(new URL('./cart-prices-step.mjs', import.meta.url), 'utf8')
  assert.equal(step.includes('from region where id = $1'), false, 'no is_tax_inclusive read from the region table')
  assert.ok(step.includes("if (original.preference === undefined) {"), 'the original is recorded once, before the first pass')
  assert.ok(step.includes("if (preference?.exists) await adminPost(`/admin/regions/${regionUsd.id}`, { is_tax_inclusive: preference.is_tax_inclusive }, await admin())"), 'an existing flag is restored through the admin region update')
  assert.ok(step.includes("update price_preference set deleted_at = now() where attribute = 'region_id' and value = $1 and deleted_at is null"), 'a row the passes created is soft-deleted')
  assert.ok(step.includes('verdict.ok && operatorsLeft.length === 0 && restored.ok'), 'cleanup verifies the preference against the original')
})
