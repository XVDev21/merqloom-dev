// C6-T disposable fixtures (docs/handoffs/C6-JOURNEYS.md, D6). Everything here runs only inside the worker that
// scripts/c6-runner.mjs starts, against throwaway databases with synthetic data. Existing fixtures are called unchanged; the two
// texts below that the C5b-0 runner keeps inside itself are copied here because it does not export them.
//   node scripts/c6-fixtures.mjs operators   profile B: two native Admin users, the owner binding files and one buyer
//   node scripts/c6-fixtures.mjs public      profiles A and C: the store facts the storefront needs
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

export const backend = 'http://127.0.0.1:19001'
export const fixturePath = '/tmp/c6-fixture.json'
export const operatorsPath = '/run/c6/operators.json'
export const markersPath = '/run/c6/markers.txt'
export const fixture = () => JSON.parse(readFileSync(fixturePath, 'utf8'))
const storePackage = new URL('../apps/storefront/package.json', import.meta.url)

export async function connect(url = process.env.DATABASE_URL) {
  const { Client } = createRequire(storePackage)('pg')
  const db = new Client({ connectionString:url })
  await db.connect()
  return db
}

const save = value => writeFileSync(fixturePath, JSON.stringify(value), { mode:0o600 })
const secretValue = () => {
  const value = randomBytes(20).toString('hex')
  appendFileSync(markersPath, value + '\n')
  return value
}

async function publicFacts() {
  const db = await connect()
  try {
    const one = async sql => {
      const { rows } = await db.query(sql)
      assert.equal(rows.length, 1, sql)
      return rows[0]
    }
    const store = await one('select id, default_sales_channel_id as channel from store where deleted_at is null')
    const key = await one(`select token from api_key where title = 'Default Publishable API Key' and type = 'publishable'
      and revoked_at is null and deleted_at is null`)
    const location = await db.query(`select id from stock_location where name = 'Fictional North supplier stock' and deleted_at is null`)
    save({ storeId:store.id, channelId:store.channel, defaultKey:key.token, supplierLocationId:location.rows[0]?.id })
  } finally { await db.end() }
}

async function operators() {
  const { createOperator } = await import('./native-admin-test-helper.mjs')
  await publicFacts()
  const base = fixture()
  const seeded = JSON.parse(readFileSync('/tmp/c5b-fixture.json', 'utf8'))
  const db = await connect()
  const users = {}
  try {
    for (const role of ['owner', 'other']) {
      const email = `c6-${role}-${randomBytes(6).toString('hex')}@c6.example.test`
      const password = secretValue()
      await createOperator(db, backend, email, password)
      const { rows:[user] } = await db.query('select id from "user" where email=$1 and deleted_at is null', [email])
      users[role] = { id:user.id, email, password }
    }
  } finally { await db.end() }
  writeFileSync(operatorsPath, JSON.stringify(users), { mode:0o600 })
  // The two bindings name the same owner: C4-0 payment reads, and the supplier grant that imports stock and retries.
  const owner = { ownerId:users.owner.id, storeId:base.storeId, adminOrigin:backend, channelIds:[seeded.channelId] }
  writeFileSync('/run/c6/owner.json', JSON.stringify({ ...owner, sources:[], permissions:['read'] }), { mode:0o600 })
  writeFileSync('/run/c6/supplier-owner.json', JSON.stringify({ ...owner,
    sources:[{ supplierId:seeded.supplierId, locationId:base.supplierLocationId }],
    permissions:['read', 'import', 'retry'] }), { mode:0o600 })

  const buyers = []
  for (const role of ['buyer', 'other']) {
    const email = `c6-${role}-${randomBytes(6).toString('hex')}@c6.example.test`
    const password = secretValue()
    const call = async (path, body, headers = {}) => {
      const answer = await fetch(backend + path, { method:'POST', headers:{ 'content-type':'application/json',
        'x-publishable-api-key':seeded.publishableKey, ...headers }, body:JSON.stringify(body) })
      assert.equal(answer.status, 200, `${path} answered ${answer.status}`)
      return answer.json()
    }
    const registered = await call('/auth/customer/emailpass/register', { email, password })
    await call('/store/customers', { email, first_name:'Synthetic', last_name:'Buyer' },
      { authorization:'Bearer ' + registered.token })
    buyers.push({ email, password })
  }
  save({ ...base, ...seeded, supplierLocationId:base.supplierLocationId, buyer:buyers[0], otherBuyer:buyers[1] })
}

// Runs with medusa exec after the MQ-203 fixture has linked the supplier topology, as in scripts/c5b-runner.mjs: the demo region
// that holds `ph` becomes USD, and the supplier variant and shipping option gain USD prices beside their PHP ones.
export const supplierSeed = String.raw`
import { writeFileSync } from 'node:fs'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MedusaError } from '@medusajs/framework/utils'
import { updateProductVariantsWorkflow, updateRegionsWorkflow, updateShippingOptionsWorkflow } from '@medusajs/medusa/core-flows'

export default async function c6Seed({ container }: { container:MedusaContainer }) {
  if (process.env.C6_SEED !== 'yes') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Disposable C6 seed only.')
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const one = async (entity: string, fields: string[], filters: Record<string, unknown>) => {
    const { data } = await query.graph({ entity, fields, filters })
    if (data.length !== 1) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Expected one ' + entity)
    return data[0] as Record<string, any>
  }
  const variant = await one('product_variant', ['id'], { sku:'MQ-SUPPLIER-POUCH' })
  const option = await one('shipping_option', ['id'], { name:'Simulated supplier shipping' })
  const region = await one('region', ['id'], { currency_code:'php' })
  const supplier = await one('supplier', ['id'], { code:'fictional-north' })
  const channel = await one('sales_channel', ['id'], { name:'MQ-203a supplier routing proof' })
  const key = await one('api_key', ['token'], { title:'MQ-203a supplier proof key' })
  await updateProductVariantsWorkflow(container).run({ input:{ selector:{ id:variant.id },
    update:{ prices:[{ currency_code:'php', amount:320 }, { currency_code:'usd', amount:7 }] } } })
  await updateShippingOptionsWorkflow(container).run({ input:[{ id:option.id,
    prices:[{ currency_code:'php', amount:10 }, { currency_code:'usd', amount:5 }] }] })
  await updateRegionsWorkflow(container).run({ input:{ selector:{ id:region.id },
    update:{ currency_code:'usd', payment_providers:['pp_system_default', 'pp_mq-sim_mq-sim'] } } })
  writeFileSync('/tmp/c5b-fixture.json', JSON.stringify({ regionId:region.id, publishableKey:key.token,
    channelId:channel.id, variantId:variant.id, supplierId:supplier.id, shippingOptionName:'Simulated supplier shipping',
    providerId:'pp_mq-sim_mq-sim' }), { mode:0o600 })
}
`

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const action = process.argv[2]
  const run = action === 'operators' ? operators : action === 'public' ? publicFacts : null
  if (!run) { console.error('Usage: node scripts/c6-fixtures.mjs operators|public'); process.exit(1) }
  run().catch(error => { console.error(error.message); process.exitCode = 1 })
}
