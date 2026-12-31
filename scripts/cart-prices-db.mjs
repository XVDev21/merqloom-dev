// B2-Q: the database steps of the cart-prices phase. Runs inside the dx-a worker, through the guarded command of the runner, and
// through the native Admin API for the reprice. UNVERIFIED UNTIL THE LIVE RUN. Dependencies are injected, so the offline tests
// run with fakes; the live run supplies the real database, the operator from createOperator, and the worker's state file.
// The reprice never writes the price table directly: it goes through POST /admin/products/:id/variants/:variant_id.

export function snapshotLine(row) {
  return { unit_price: Number(row.unit_price), metadata: row.metadata ?? {}, updated_at: row.updated_at }
}

// Nothing may change between two snapshots: unit price, metadata and updated_at are compared together.
export function checkNoWrite(a, b) {
  const findings = []
  if (a.unit_price !== b.unit_price) findings.push(`unit_price changed ${a.unit_price} -> ${b.unit_price}`)
  if (JSON.stringify(a.metadata) !== JSON.stringify(b.metadata)) findings.push('metadata changed')
  if (a.updated_at !== b.updated_at) findings.push(`updated_at changed ${a.updated_at} -> ${b.updated_at}`)
  return findings
}

// C: the line now holds the new price, the agreed price is recorded in the currency, and the other keys are kept.
export function checkConfirm({ after, to, currency, keep }) {
  const findings = []
  if (Number(after.unit_price) !== to) findings.push(`unit_price is ${after.unit_price}, expected ${to}`)
  if (after.metadata?.merqloom_added_price !== String(to)) findings.push(`merqloom_added_price is ${after.metadata?.merqloom_added_price}, expected ${to}`)
  if (after.metadata?.merqloom_added_currency !== currency) findings.push('merqloom_added_currency is not the cart currency')
  for (const [key, value] of Object.entries(keep)) if (after.metadata?.[key] !== value) findings.push(`metadata ${key} was not kept`)
  return findings
}

// db-1: the bound customer's open cart and line; the existing price id; the reprice through the admin; the state and the before mark.
export async function db1({ findCart, readLine, readPriceId, operator, adminPost, write, from, to, customerId, productId, variantId }) {
  const cart = await findCart(customerId)
  const row = await readLine(cart.id, variantId)
  const priceId = await readPriceId(variantId, 'usd')
  const token = await operator()
  await adminPost(`/admin/products/${productId}/variants/${variantId}`, { prices: [{ id: priceId, currency_code: 'usd', amount: to }] }, token)
  const before = snapshotLine(row)
  await write('state', { customerId, productId, variantId, priceId, from, to })
  await write('marks', { before })
  return { ok: true, cartId: cart.id, lineId: row.id, before }
}

// db-1b: the line after D, recorded for the no-write check between D and C.
export async function db1b({ readLine }) {
  return { afterD: snapshotLine(await readLine()) }
}

// db-2: the no-write check (D changed nothing), the refused checkout (B prepared nothing), and the confirmation (C).
export async function db2({ marks, line, to, currency, keep, counts }) {
  const d = checkNoWrite(marks.before, marks.afterD)
  const b = counts.payments === 0 && counts.orders === 0 ? [] : [`payments ${counts.payments}, orders ${counts.orders}`]
  const c = checkConfirm({ after: line, to, currency, keep })
  return [
    { id: 'D-no-write', ok: d.length === 0, findings: d },
    { id: 'B-nothing-prepared', ok: b.length === 0, findings: b },
    { id: 'C-confirmed', ok: c.length === 0, findings: c },
  ]
}

// tax-1 and tax-2: one region pass each. The flag change does not refresh existing carts (there is no force_refresh), so the basis
// is read from a freshly added line, whose unit_price comes from the add, and compared with the variant's calculated_amount.
export async function taxStep({ pass, setRegion, addFresh, calculated, cleanupId }) {
  await setRegion(pass.region, pass.update)
  const fresh = await addFresh()
  const amount = await calculated()
  const same = Number(fresh.unit_price) === Number(amount)
  return { basis: { inclusive: pass.is_tax_inclusive, basis: same ? 'unit-price-equals-calculated' : 'unit-price-differs', same },
    created: [cleanupId ?? fresh.id] }
}
