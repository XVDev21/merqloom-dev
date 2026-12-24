// C4-0-T gate stages and sequence suite (docs/handoffs/C4-0-PAYMENT-STATES.md). Runs only inside the worker that
// scripts/c4-runner.mjs starts, which sets C4_STAGE: closed | gate-off | migration | sequences.
// The sequence cases are added with the C4-0-S simulator helper (scripts/payment-proof-sim.mjs).
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const stage = process.env.C4_WORKER === 'yes' ? process.env.C4_STAGE : undefined
const only = name => ({ skip:stage === name ? false : `runs in the C4 runner's ${name} stage` })
const backend = 'http://127.0.0.1:19000'
const fixture = () => JSON.parse(readFileSync('/tmp/c4-fixture.json', 'utf8'))

async function store(path, body, headers = {}) {
  const answer = await fetch(backend + path, { method:body === undefined ? 'GET' : 'POST',
    headers:{ 'content-type':'application/json', 'x-publishable-api-key':fixture().publishableKey, ...headers },
    body:body === undefined ? undefined : JSON.stringify(body) })
  const result = await answer.json().catch(() => null)
  assert.equal(answer.status, 200, `${path} answered ${answer.status} ${result?.message ?? ''}`)
  return result
}

// The native completion, with the proof the storefront would send (api/store/carts/completion-access.ts).
function complete(cartId) {
  const expiry = Math.floor(Date.now() / 1000) + 60
  const mac = createHmac('sha256', Buffer.from(process.env.MERQLOOM_CHECKOUT_SECRET, 'hex'))
    .update(`merqloom:store:complete:v1\n${cartId}\n${fixture().publishableKey}\n${expiry}`).digest('hex')
  return store(`/store/carts/${cartId}/complete`, {}, { 'x-merqloom-checkout-proof':`${expiry}.${mac}` })
}

// A native checkout up to a payment session for the given provider.
async function session(provider) {
  const { regionId, variantId, shippingOptionId } = fixture()
  const { cart } = await store('/store/carts', { region_id:regionId, email:'c4-buyer@c4.example.test',
    shipping_address:{ first_name:'Synthetic', last_name:'Buyer', address_1:'1 Proof Street', city:'Proof', country_code:'us', postal_code:'00000' } })
  await store(`/store/carts/${cart.id}/line-items`, { variant_id:variantId, quantity:1 })
  await store(`/store/carts/${cart.id}/shipping-methods`, { option_id:shippingOptionId })
  const { payment_collection:collection } = await store('/store/payment-collections', { cart_id:cart.id })
  const { payment_collection:ready } = await store(`/store/payment-collections/${collection.id}/payment-sessions`, { provider_id:provider })
  return { cartId:cart.id, collection:ready, session:ready.payment_sessions.find(item => item.provider_id === provider) }
}

test('gate off: the simulator webhook is the native unknown-provider answer', only('closed'), async () => {
  const answer = await fetch(backend + '/hooks/payment/mq-sim_mq-sim', { method:'POST', headers:{ 'content-type':'application/json' }, body:'{}' })
  assert.equal(answer.status, 400)
  assert.equal(await answer.text(), 'Webhook Error: Payment provider pp_mq-sim_mq-sim is not configured')
})

test('gate off: the owner routes are an empty private 404 before authentication', only('closed'), async () => {
  for (const path of ['/admin/payment-proof/orders/order_none', '/admin/payment-proof/sessions/payses_none']) {
    const answer = await fetch(backend + path)
    assert.equal(answer.status, 404, path)
    assert.equal(await answer.text(), '', path)
    assert.match(answer.headers.get('cache-control') ?? '', /private/, path)
    assert.match(answer.headers.get('cache-control') ?? '', /no-store/, path)
  }
})

// Compared before and after the migration, without ids or times.
test('gate off: a system-default checkout is the same as on a fresh install', only('gate-off'), async () => {
  const { cartId, collection, session:chosen } = await session('pp_system_default')
  const done = await complete(cartId)
  assert.equal(done.type, 'order')
  const { regions } = await store('/store/regions?fields=id,currency_code,*payment_providers')
  const observed = {
    providers:regions.map(region => [region.currency_code, region.payment_providers.map(item => item.id).sort()]).sort(),
    session:[chosen.provider_id, chosen.status, chosen.amount, chosen.currency_code],
    collection:[collection.amount, collection.currency_code],
    order:[done.order.status, done.order.payment_status, done.order.total, done.order.currency_code],
  }
  const path = '/tmp/c4-gate-off.json'
  if (existsSync(path)) assert.deepEqual(observed, JSON.parse(readFileSync(path, 'utf8')))
  else writeFileSync(path, JSON.stringify(observed))
})

test('the ledger tables exist only after the marked migration', only('migration'), async () => {
  const { Client } = createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')
  const db = new Client({ connectionString:process.env.DATABASE_URL })
  await db.connect()
  try {
    for (const table of ['payment_proof_event', 'payment_proof_refusal']) {
      const { rows } = await db.query('select to_regclass($1) as found', ['public.' + table])
      assert.equal(Boolean(rows[0].found), process.env.C4_EXPECT === 'present', table)
    }
  } finally { await db.end() }
})
