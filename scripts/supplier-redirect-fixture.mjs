// SUPPLIER-REDIRECT (Q, Milestone A): one synthetic supplier buyer for the disposable proof stack. Runs only inside the worker that
// scripts/dx-a-runner.mjs --supplier-redirect starts, against the throwaway mq203a_proof database and example.test accounts.
//   node scripts/supplier-redirect-fixture.mjs buyer   registers the buyer and writes the state file (mode 0600); prints no credentials
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export const backend = 'http://127.0.0.1:19001'
export const statePath = '/tmp/supplier-redirect-fixture.json'
export const handle = 'organizer-pouch'
export const productPage = `/store/${handle}`
// The supplier publishable key is the MQ-203a proof key that the supplier seed records; it is never the default key.
export const supplierKeyPath = '/tmp/c5b-fixture.json'

export async function supplierBuyer({
  read = readFileSync, write = writeFileSync, fetchImpl = fetch, origin = backend,
  random = () => randomBytes(6).toString('hex'), secret = () => randomBytes(24).toString('hex'),
} = {}) {
  const { publishableKey } = JSON.parse(read(supplierKeyPath, 'utf8'))
  if (typeof publishableKey !== 'string' || !/^pk_[A-Za-z0-9]+$/.test(publishableKey)) throw new Error('no supplier publishable key')
  const email = `supplier-redirect-${random()}@example.test`
  const password = secret()
  const call = async (path, body, headers = {}) => {
    const answer = await fetchImpl(origin + path, { method:'POST', headers:{ 'content-type':'application/json',
      'x-publishable-api-key':publishableKey, ...headers }, body:JSON.stringify(body) })
    if (answer.status !== 200) throw new Error(`${path} answered ${answer.status}`)
    return answer.json()
  }
  const registered = await call('/auth/customer/emailpass/register', { email, password })
  await call('/store/customers', { email, first_name:'Synthetic', last_name:'Supplier' },
    { authorization:'Bearer ' + registered.token })
  write(statePath, JSON.stringify({ publishableKey, handle, productPage, supplierBuyer:{ email, password } }), { mode:0o600 })
  return { handle, productPage }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] !== 'buyer') throw new Error('usage: node scripts/supplier-redirect-fixture.mjs buyer')
  await supplierBuyer()
  console.log('supplier buyer ready (credentials stay in the disposable state file)')
}

// The disposable seed for the supplier redirect run. It makes the Philippine region USD and prices the supplier variant and its
// shipping option in USD, as the C6 seed does. It does NOT touch payment providers: the simulator provider (pp_mq-sim_mq-sim)
// is registered only under the C4 payment proof, which loads on mq_c4 or the combined mq_c5b database. This run's database is
// mq203a_proof, so the provider does not exist here and naming it cannot succeed. The redirect checks never reach checkout.
export const redirectSeedSource = String.raw`
import { writeFileSync } from 'node:fs'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, MedusaError } from '@medusajs/framework/utils'
import { updateProductVariantsWorkflow, updateRegionsWorkflow, updateShippingOptionsWorkflow } from '@medusajs/medusa/core-flows'

export default async function redirectSeed({ container }: { container: MedusaContainer }) {
  if (process.env.REDIRECT_SEED !== 'yes') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Disposable supplier redirect seed only.')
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
  await updateRegionsWorkflow(container).run({ input:{ selector:{ id:region.id }, update:{ currency_code:'usd' } } })
  writeFileSync('/tmp/c5b-fixture.json', JSON.stringify({ regionId:region.id, publishableKey:key.token,
    channelId:channel.id, variantId:variant.id, supplierId:supplier.id, shippingOptionName:'Simulated supplier shipping' }), { mode:0o600 })
}
`

// Redacts credentials inside any connection string before a message leaves the worker. A regex literal, pasted into the wrapper as code.
export const redactLiteral = String.raw`/(postgres(?:ql)?:\/\/)[^@\s/]*@/g`

// The one entry point the worker runs through medusa exec. It runs one named step, prints one result line with the error's name,
// code and a redacted message, and rethrows so that medusa exits non-zero. The safe logger never sees the message.
export const redirectStepSource = String.raw`
import type { MedusaContainer } from '@medusajs/framework'
import fixture from './mq203a-routing-fixture'
import seed from './redirect-seed'

const steps: Record<string, (input: { container: MedusaContainer }) => Promise<void>> = { fixture, seed }
const redact = (text: string) => text.replace(${redactLiteral}, '$1***@').slice(0, 300)

export default async function redirectStep({ container }: { container: MedusaContainer }) {
  const name = process.env.REDIRECT_STEP ?? ''
  const run = steps[name]
  if (!run) throw new Error('unknown redirect step')
  try {
    await run({ container })
    console.log('REDIRECT_STEP_RESULT ' + JSON.stringify({ step: name, ok: true }))
  } catch (error) {
    const failure = error as { name?: unknown; code?: unknown; message?: unknown }
    console.log('REDIRECT_STEP_RESULT ' + JSON.stringify({ step: name, ok: false,
      name: typeof failure.name === 'string' ? failure.name : null,
      code: typeof failure.code === 'string' ? failure.code : null,
      message: redact(String(failure.message ?? '')) }))
    throw error
  }
}
`
