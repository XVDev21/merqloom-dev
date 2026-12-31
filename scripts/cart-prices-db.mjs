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

// The store listing fields: the storefront's own price fields (catalog.ts priceFields), plus handle, title and metadata. The
// variants' inventory_quantity is returned only when it is asked for explicitly, so it is named here.
export const listingFields = 'id,title,handle,metadata,variants.id,variants.title,variants.manage_inventory,variants.inventory_quantity,*variants.calculated_price'

// A listing answer: a non-200 is its own error, and a body without a products array is never read as "no products".
export function listingAnswer(status, body, excerpt = '') {
  if (status !== 200) return { ok: false, error: `store listing answered ${status}${excerpt ? ': ' + excerpt : ''}`, status }
  if (!body || !Array.isArray(body.products)) return { ok: false, error: 'store listing had no products array', status, count: 0 }
  return { ok: true, products: body.products, status }
}

// Per-product reasons, for the first five products: why each one was not chosen.
export function reasonsOf(products) {
  return products.slice(0, 5).map(product => {
    const variant = (product.variants ?? [])[0] ?? {}
    return { handle: product.handle, source: product.metadata?.source ?? null, manage_inventory: variant.manage_inventory ?? null,
      inventory_quantity: variant.inventory_quantity ?? null, currency: variant.calculated_price?.currency_code ?? null }
  })
}

// db-0: one direct, published product whose variant is managed-inventory and priced in the cart currency, chosen through the store
// listing. Writes the handle and the variant id to the partial state; the browser needs the handle before the reprice.
export async function db0({ listProducts, write, currency, since }) {
  const products = await listProducts()
  const chosen = products.find(product => product.metadata?.source === 'direct' && product.variants?.some(variant => variant.manage_inventory &&
    Number(variant.inventory_quantity) >= 2 && variant.calculated_price?.currency_code === currency))
  if (!chosen) return { ok: false, error: `no direct, managed-inventory product priced in ${currency}`, count: products.length, reasons: reasonsOf(products) }
  const variant = chosen.variants.find(item => item.manage_inventory && item.calculated_price?.currency_code === currency)
  await write('state-partial', { handle: chosen.handle, title: chosen.title, productId: chosen.id, variantId: variant.id, currency, since })
  return { ok: true, handle: chosen.handle, title: chosen.title, productId: chosen.id, variantId: variant.id, currency, since }
}

// The PH region of the stack: the region that contains the country ph, with its own currency. A stack with no PH region stops with a
// clear answer, never a TypeError. The stack bootstraps PHP unless it is the commercial profile, so the currency is read, not assumed.
export function phRegion(rows) {
  const found = (rows ?? []).filter(row => row && row.id && typeof row.currency_code === 'string' && /^[a-z]{3}$/.test(row.currency_code))
  if (found.length === 0) return { ok: false, error: 'no PH region' }
  return { ok: true, id: found[0].id, currency: found[0].currency_code }
}

// db-1: the bound customer's open cart and the line the buyer added in browser-1; the existing price id; the reprice through the
// admin to the line's price plus two; the full state and the before mark. The new price is read from the line, not guessed.
export async function db1({ findCart, readLine, readPriceId, operator, adminPost, write, customerId, handle, productId, variantId, currency, since }) {
  const cart = await findCart()
  const row = await readLine(cart.id, variantId)
  const from = Number(row.unit_price)
  const to = from + 2
  const priceId = await readPriceId(variantId, currency)
  const token = await operator()
  await adminPost(`/admin/products/${productId}/variants/${variantId}`, { prices: [{ id: priceId, currency_code: currency, amount: to }] }, token)
  const before = snapshotLine(row)
  await write('state', { ...(customerId ? { customerId } : {}), currency, handle, productId, variantId, since, priceId, from, to })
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

// The buyer's open cart, found by its line: the carts with a live line for the variant, created after the database time db-0 recorded.
// Exactly one open cart is required; none or several is a clear answer. The customer is kept only when the cart has one.
export function lineCartOf(rows, email = 'the buyer') {
  const open = (rows ?? []).filter(row => row && row.completed_at === null)
  if (open.length === 0) return { ok: false, error: `no open cart with the line for the variant (${email})` }
  if (open.length > 1) return { ok: false, error: `more than one open cart with the line for the variant (${email})` }
  const row = open[0]
  return { ok: true, cart: { id: row.id }, customerId: row.customer_id ?? undefined }
}

// The calculated price as the store API computes it for the buyer's region (the admin variant read has no pricing context).
export function calculatedFromStore(products, variantId) {
  const variant = (products ?? []).flatMap(product => product.variants ?? []).find(item => item.id === variantId)
  const amount = Number(variant?.calculated_price?.calculated_amount)
  if (!variant?.calculated_price || !Number.isFinite(amount)) return { ok: false, error: `no calculated price for ${variantId} in the store listing` }
  return { ok: true, amount }
}
