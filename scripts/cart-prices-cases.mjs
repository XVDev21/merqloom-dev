// B2-Q: journeys B, C and D of the cart-prices phase as separate cases. Each case runs its own form posts and reads the database
// back; the browser's answer is never the evidence. Dependencies are injected, so the same code runs offline (fakes in the test)
// and on the disposable stack. Each case catches its own failure: one case never hides another.

// The form a no-JS browser would post. Field order is the order given.
export function formBody(action, fields = {}) {
  return new URLSearchParams([['action', action], ...Object.entries(fields)])
}

const finding = (id, message) => ({ id, ok: false, findings: [message] })

// B: checkout refuses before confirmation. Nothing is prepared (payment and order counts unchanged) and the session stays open.
export async function caseB({ post, db, session, cart }) {
  const before = { payments: await db.count('payment', cart), orders: await db.count('order', cart), phase: await session.phase() }
  try {
    const answer = await post(formBody('prepare', { email: 'synthetic-b@example.test', first_name: 'Synthetic', last_name: 'Shopper',
      address_1: '1 Test Road', city: 'Test City', postal_code: '1000' }))
    const findings = []
    if (!String(answer.location).startsWith('/store/cart?error=prices')) findings.push(`B: expected error=prices, got ${answer.location}`)
    const payments = await db.count('payment', cart), orders = await db.count('order', cart)
    if (payments !== before.payments) findings.push(`B: payment collections changed ${before.payments} -> ${payments}`)
    if (orders !== before.orders) findings.push(`B: orders changed ${before.orders} -> ${orders}`)
    const phase = await session.phase()
    if (phase !== 'open') findings.push(`B: session phase is ${phase}, expected open`)
    return { id: 'B', ok: findings.length === 0, findings }
  } catch (error) {
    return finding('B', `B: ${error.message}`)
  }
}

// C: confirming reprices the changed line. The line's unit_price and agreed price are read back; other metadata keys survive.
export async function caseC({ post, db, cart, lineId, next, token, expect }) {
  try {
    const before = await db.line(lineId)
    await post(formBody('accept-prices', { next, prices: token }))
    const after = await db.line(lineId)
    const findings = []
    if (Number(after.unit_price) !== expect.unit) findings.push(`C: unit_price is ${after.unit_price}, expected ${expect.unit}`)
    if (after.metadata?.merqloom_added_price !== expect.agreed) findings.push(`C: merqloom_added_price is ${after.metadata?.merqloom_added_price}, expected ${expect.agreed}`)
    if (after.metadata?.merqloom_added_currency !== expect.currency) findings.push(`C: merqloom_added_currency is ${after.metadata?.merqloom_added_currency}`)
    for (const [key, value] of Object.entries(expect.keep ?? {})) {
      if (after.metadata?.[key] !== value) findings.push(`C: metadata key ${key} was not kept (${after.metadata?.[key]})`)
    }
    if (findings.length === 0 && before.unit_price === after.unit_price) findings.push('C: unit_price did not change')
    return { id: 'C', ok: findings.length === 0, findings }
  } catch (error) {
    return finding('C', `C: ${error.message}`)
  }
}

// D: a stale confirmation (a price moved again after it was shown) writes nothing; the cart answers with the new prices.
export async function caseD({ post, db, cart, lineId, next, token, before }) {
  try {
    const answer = await post(formBody('accept-prices', { next, prices: token }))
    const after = await db.line(lineId)
    const findings = []
    if (!String(answer.location).startsWith('/store/cart?error=prices')) findings.push(`D: expected error=prices, got ${answer.location}`)
    if (after.unit_price !== before.unit_price) findings.push(`D: unit_price changed ${before.unit_price} -> ${after.unit_price}`)
    if (JSON.stringify(after.metadata) !== JSON.stringify(before.metadata)) findings.push('D: line metadata changed')
    return { id: 'D', ok: findings.length === 0, findings }
  } catch (error) {
    return finding('D', `D: ${error.message}`)
  }
}

// A: the cart shows "Price changed from X to Y" exactly once, inside the changed line's own block, and no other line shows it.
// Runs on the rendered cart HTML (the browser's page source). Synchronous: it reads the text only.
export function caseA({ page, lineName, from, to }) {
  const notice = `Price changed from ${from} to ${to}`
  const count = page.split(notice).length - 1
  const findings = []
  if (count === 0) findings.push('A: no price-change notice for the changed line')
  if (count > 1) findings.push(`A: the notice appears ${count} times, expected once`)
  if (count === 1) {
    const start = page.indexOf(`>${lineName}<`)
    const end = page.indexOf('<li', start + 1)
    const at = page.indexOf(notice)
    if (start < 0 || at < start || (end >= 0 && at > end)) findings.push(`A: the notice is not inside the ${lineName} line`)
  }
  return { id: 'A', ok: findings.length === 0, findings }
}
