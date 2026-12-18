import assert from 'node:assert/strict'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, ProductStatus, type createPgConnection } from '@medusajs/framework/utils'
import { createProductsWorkflow } from '@medusajs/medusa/core-flows'
import { commercialBootstrapSelected, provisionCommercial } from '../lib/commercial-bootstrap'

export default async function verify({ container, args }: { container: MedusaContainer; args: string[] }) {
  assert.ok(commercialBootstrapSelected() && process.env.MERQLOOM_C1_DISPOSABLE === 'yes')
  const db = container.resolve<ReturnType<typeof createPgConnection>>(ContainerRegistrationKeys.PG_CONNECTION)
  const { rows: [target] } = await db.raw("select current_database() as name, current_setting('merqloom.c1_disposable', true) as disposable")
  assert.match(target.name, /^mq_c1_s1a_(green|retry)$/)
  assert.equal(target.disposable, 'enabled')
  const command = args[0]
  assert.ok(['rerun', 'partial', 'prices'].includes(command))
  const identity = async () => Promise.all(
    ['region', 'store', 'sales_channel', 'api_key'].map(table => db(table).whereNull('deleted_at').orderBy('id').pluck('id'))
  )
  for (const table of ['product', 'supplier', 'order', 'customer', 'user', 'shipping_option']) {
    assert.equal((await db(table).select('id')).length, 0)
  }
  const initial = await identity()
  if (command === 'partial') {
    // Recreate the durable state after key creation and before linking.
    assert.equal((await db('publishable_api_key_sales_channel').select('id')).length, 0)
  }
  await provisionCommercial(container)
  const first = await identity()
  assert.ok(first.every(ids => ids.length === 1))
  assert.deepEqual(first[0], initial[0])
  assert.deepEqual(first, initial)
  await provisionCommercial(container)
  assert.deepEqual(await identity(), first)
  if (command === 'prices') {
    const channelId = first[2][0]
    await createProductsWorkflow(container).run({ input: {
      products: ['usd', 'php'].map(currency => ({
        title: 'Synthetic ' + currency, handle: 'c1-price-' + currency, status: ProductStatus.PUBLISHED,
        sales_channels: [{ id: channelId }], options: [{ title: 'Style', values: ['Standard'] }],
        variants: [{ title: 'Standard', options: { Style: 'Standard' }, manage_inventory: false,
          prices: [{ currency_code: currency, amount: currency === 'usd' ? 12.34 : 450 }] }],
      })),
    } })
  }
  console.log('C1_BOOTSTRAP_FIXTURE_PASSED', command)
}
