#!/usr/bin/env node
// B2-Q: the database and Admin steps of the cart-prices phase, run inside the dx-a worker: node scripts/cart-prices-step.mjs <step>.
// Reads and writes the state file (/tmp/cart-prices-state.json, mode 0600), and prints exactly one JSON result line. The operator
// token is held in memory for the step that needs it; it is never written to the state file, the marks or the logs.
// UNVERIFIED UNTIL THE LIVE RUN. The DB helper is the one the profile DB tests use (c6-fixtures.mjs connect).
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { backend, connect } from './c6-fixtures.mjs'
import { createOperator } from './native-admin-test-helper.mjs'
import { originalPreference, preferenceMatches, preferenceQuery } from './cart-prices-tax.mjs'
import { calculatedFromStore, db0, db1, db1b, db2, lineCartOf, listingAnswer, listingFields, phRegion, snapshotLine, taxStep } from './cart-prices-db.mjs'
import { marksError, stateFileError } from './cart-prices-order.mjs'
import { readPriceId, verifyCleanup } from './cart-prices-steps.mjs'
import { excerptOf, fixturePath, operatorEmailFor, operatorSteps, publishableKeyFrom } from './cart-prices-key.mjs'

const statePath = '/tmp/cart-prices-state.json'
const marksPath = '/tmp/cart-prices-marks.json'
const restorePath = '/tmp/cart-prices-restore.json'
const buyerEmail = 'profile-p@example.test'
// Read from the fixture file at the moment a store call needs it; a missing key is a clear error, never a silent empty header.
const keyOf = () => publishableKeyFrom(existsSync(fixturePath) ? readFileSync(fixturePath, 'utf8') : undefined)

const read = path => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {})
const rowsOf = async (db, text) => (await db.query(text)).rows
const writeSecret = (path, data) => writeFileSync(path, JSON.stringify(data), { mode: 0o600 })

async function main(step) {
  const db = await connect()
  try {
    const one = async (text, values) => (await db.query(text, values)).rows[0]
    // The PH region of this stack, found by country, with its own currency (PHP in the non-commercial stack, USD in the commercial one).
    const found = phRegion(await rowsOf(db, `select r.id, r.currency_code from region r join region_country rc on rc.region_id = r.id
      where rc.iso_2 = 'ph' and r.deleted_at is null and rc.deleted_at is null`))
    if (!found.ok) return found
    const regionUsd = { id: found.id }
    const currency = found.currency
    const admin = async () => {
      // Held in memory only: the operator is created in this process and its password is never printed or stored.
      return createOperator(db, backend, operatorEmailFor(step), randomBytes(24).toString('hex'))
    }
    const adminPost = async (path, body, token) => {
      const response = await fetch(backend + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(`admin ${path} answered ${response.status}`)
      return response.json()
    }
    const adminGet = async (path, token) => {
      const response = await fetch(backend + path, { headers: { authorization: `Bearer ${token}` } })
      if (!response.ok) throw new Error(`admin ${path} answered ${response.status}`)
      return response.json()
    }
    const readLineRow = async (cartId, variantId) => (await one(
      'select id, unit_price, metadata, updated_at from cart_line_item where cart_id = $1 and variant_id = $2 and deleted_at is null', [cartId, variantId]))

    if (step === 'db-0') {
      const key = keyOf()
      if (!key.ok) return key
      const response = await fetch(`${backend}/store/products?${new URLSearchParams({ region_id: regionUsd.id, limit: '50', fields: listingFields })}`, {
        headers: { 'x-publishable-api-key': key.key } })
      const text = await response.text()
      let body = null
      try { body = JSON.parse(text) } catch { body = null }
      const answer = listingAnswer(response.status, body, excerptOf(text))
      if (!answer.ok) return answer
      // The database time is recorded now: the buyer's cart is the one created after it, with the line this run adds.
      const since = (await one('select now()::text as since')).since
      const result = await db0({ currency, since, listProducts: async () => answer.products, write: async (file, data) => writeSecret(statePath, { ...read(statePath), ...data }) })
      return { ...result, status: answer.status }
    }
    if (step === 'db-1') {
      const partial = read(statePath)
      const token = await admin()
      const found = lineCartOf(await cartRowsOf(db, partial), buyerEmail)
      if (!found.ok) return found
      const result = await db1({
        findCart: async () => found.cart,
        readLine: async (cartId, variantId) => readLineRow(cartId, variantId),
        readPriceId: async (variantId, cur) => readPriceId((await adminGet(`/admin/products/${partial.productId}/variants/${variantId}?fields=*prices`, token)).variant.prices ?? [], cur),
        operator: async () => token,
        adminPost,
        write: async (file, data) => {
          if (file === 'state') {
            const full = { ...partial, ...data }
            const error = stateFileError(full)
            if (error) throw new Error(`state: ${error}`)
            writeSecret(statePath, full)
          } else writeSecret(marksPath, data)
        },
        customerId: found.customerId, since: partial.since, handle: partial.handle, productId: partial.productId, variantId: partial.variantId, currency: partial.currency,
      })
      return { ok: result.ok, from: result.before.unit_price }
    }
    if (step === 'db-1b') {
      const state = read(statePath)
      const afterD = snapshotLine(await readLineRow(await cartOf(db, state), state.variantId))
      // Merged into the marks: db-1's before mark is kept, and afterD is added for db-2.
      writeSecret(marksPath, { ...read(marksPath), afterD })
      return { ok: true, afterD }
    }
    if (step === 'db-2') {
      const state = read(statePath), marks = read(marksPath)
      const missing = marksError(marks)
      if (missing) return { ok: false, error: missing }
      const cartId = await cartOf(db, state)
      const line = await readLineRow(cartId, state.variantId)
      // The links are the module link tables (link-modules definitions): cart_payment_collection and order_cart, both with cart_id and deleted_at.
      const counts = { payments: (await one('select count(*)::int as n from cart_payment_collection where cart_id = $1 and deleted_at is null', [cartId])).n,
        orders: (await one('select count(*)::int as n from order_cart where cart_id = $1 and deleted_at is null', [cartId])).n }
      // The keys the buyer's line carried before the reprice, other than the agreed-price keys, must survive the confirmation.
      const keep = Object.fromEntries(Object.entries(marks.before.metadata ?? {}).filter(([key]) => !key.startsWith('merqloom_added_')))
      const findings = await db2({ marks: { before: marks.before, afterD: marks.afterD }, line, to: state.to, currency: state.currency, keep, counts })
      return { ok: findings.every(item => item.ok), findings }
    }
    if (step === 'tax-1' || step === 'tax-2') {
      const key = keyOf()
      if (!key.ok) return key
      const state = read(statePath), token = await admin()
      const passes = (await import('./cart-prices-tax.mjs')).taxPasses()
      const pass = passes[step === 'tax-1' ? 0 : 1]
      const original = read(restorePath)
      // The region's own flag is recorded once, before the first pass, so cleanup can put it back.
      if (original.preference === undefined) {
        const preference = originalPreference((await db.query(preferenceQuery, [regionUsd.id])).rows)
        if (preference.ok === false) return preference
        writeSecret(restorePath, { ...read(restorePath), preference })
      }
      const result = await taxStep({
        pass,
        setRegion: async (_, update) => adminPost(`/admin/regions/${regionUsd.id}`, update, token),
        addFresh: async () => {
          // A fresh guest cart with the variant: the native add is what sets unit_price, as a buyer's add does.
          const response = await fetch(`${backend}/store/carts`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-publishable-api-key': key.key },
            body: JSON.stringify({ region_id: regionUsd.id, items: [{ variant_id: state.variantId, quantity: 1 }] }) })
          const text = await response.text()
          if (!response.ok) throw new Error(`store cart answered ${response.status}: ${excerptOf(text)}`)
          const cart = JSON.parse(text)
          writeSecret(restorePath, { ...read(restorePath), carts: [...(read(restorePath).carts ?? []), cart.cart.id] })
          return cart.cart.items[0]
        },
        calculated: async () => {
          // The store listing for this region, after the region update: the price the buyer's region computes, not the admin read.
          const response = await fetch(`${backend}/store/products?${new URLSearchParams({ id: state.productId, region_id: regionUsd.id, limit: '1', fields: listingFields })}`, {
            headers: { 'x-publishable-api-key': key.key } })
          const body = await response.json().catch(() => null)
          const answer = listingAnswer(response.status, body, excerptOf(JSON.stringify(body)))
          if (!answer.ok) throw new Error(answer.error)
          const priced = calculatedFromStore(answer.products, state.variantId)
          if (!priced.ok) throw new Error(priced.error)
          return priced.amount
        },
        cleanupId: null,
      })
      return { ok: result.basis.same, basis: result.basis, created: result.created }
    }
    if (step === 'cleanup') {
      const original = read(restorePath)
      const created = original.carts ?? []
      // The region flag goes back through the Admin API when it was set; when it was never set, the row the passes created is soft-deleted.
      const preference = original.preference
      if (preference?.exists) await adminPost(`/admin/regions/${regionUsd.id}`, { is_tax_inclusive: preference.is_tax_inclusive }, await admin())
      else if (preference) await db.query("update price_preference set deleted_at = now() where attribute = 'region_id' and value = $1 and deleted_at is null", [regionUsd.id])
      const restored = preference ? preferenceMatches((await db.query(preferenceQuery, [regionUsd.id])).rows, preference) : { ok: true, error: null }
      // The guest carts made for the tax passes are soft-deleted in the disposable database, then checked.
      if (created.length) await db.query('update cart set deleted_at = now() where id = any($1::text[])', [created])
      const remaining = created.length ? (await db.query('select id from cart where id = any($1::text[]) and deleted_at is null', [created])).rows.map(row => row.id) : []
      // Every operator the steps created is soft-deleted (its invite too) in the disposable database, then checked.
      const emails = operatorSteps.map(operatorEmailFor)
      await db.query('update invite set deleted_at = now() where email = any($1::text[]) and deleted_at is null', [emails])
      await db.query('update "user" set deleted_at = now() where email = any($1::text[]) and deleted_at is null', [emails])
      const operatorsLeft = (await db.query('select email from "user" where email = any($1::text[]) and deleted_at is null', [emails])).rows.map(row => row.email)
      for (const file of [statePath, marksPath, restorePath]) if (existsSync(file)) unlinkSync(file)
      const verdict = verifyCleanup(created, remaining)
      return { ok: verdict.ok && operatorsLeft.length === 0 && restored.ok, left: verdict.left, operatorsLeft, created: created.length, taxFlag: restored.error ?? 'matches the original' }
    }
    throw new Error(`unknown step ${step}`)
  } finally {
    await db.end()
  }
}

// The carts with a live line for the variant, created after the recorded database time. Only the rows; lineCartOf decides.
async function cartRowsOf(db, state) {
  return (await db.query(`select c.id, c.completed_at, c.customer_id from cart c join cart_line_item li on li.cart_id = c.id
    where li.variant_id = $1 and li.deleted_at is null and c.deleted_at is null and c.created_at >= $2::timestamptz`, [state.variantId, state.since])).rows
}
async function cartOf(db, state) {
  const found = lineCartOf(await cartRowsOf(db, state), buyerEmail)
  if (!found.ok) throw new Error(found.error)
  return found.cart.id
}

const step = process.argv[2]
// Always exits 0: the JSON line carries ok. A non-zero exit would lose the line in the runner's stream.
main(step).then(result => console.log(JSON.stringify({ step, ...result })), error => {
  console.log(JSON.stringify({ step, ok: false, error: error.message }))
})
