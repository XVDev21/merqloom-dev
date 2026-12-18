import assert from 'node:assert/strict'
import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys, Modules, ProductStatus, type createPgConnection } from '@medusajs/framework/utils'
import {
  createInventoryLevelsWorkflow, createProductsWorkflow, createShippingOptionsWorkflow, createStockLocationsWorkflow,
  linkSalesChannelsToStockLocationWorkflow, updateRegionsWorkflow,
} from '@medusajs/medusa/core-flows'

export default async function fixture({ container }: { container: MedusaContainer }) {
  assert.equal(process.env.MERQLOOM_C1_RECEIPT_DISPOSABLE, 'yes')
  assert.equal(process.env.MERQLOOM_BOOTSTRAP_PROFILE, 'commercial')
  const db = container.resolve<ReturnType<typeof createPgConnection>>(ContainerRegistrationKeys.PG_CONNECTION)
  const { rows: [target] } = await db.raw("select current_database() as name, current_setting('merqloom.c1_receipt_disposable', true) as disposable")
  assert.deepEqual(target, { name: 'mq_c1_s1b_usd', disposable: 'enabled' })
  const region = await db('region').whereNull('deleted_at').first('id', 'currency_code')
  assert.equal(region?.currency_code, 'usd')
  const channel = await db('sales_channel').whereNull('deleted_at').first('id')
  const profile = await db('shipping_profile').whereNull('deleted_at').first('id')
  assert.ok(channel && profile)
  for (const table of ['product', 'stock_location', 'shipping_option', 'order']) assert.equal((await db(table).select('id')).length, 0)

  await updateRegionsWorkflow(container).run({ input: { selector: { id: region.id }, update: { payment_providers: ['pp_system_default'] } } })
  const { result: [location] } = await createStockLocationsWorkflow(container).run({
    input: { locations: [{ name: 'Synthetic USD warehouse', address: { city: 'Makati', country_code: 'ph', address_1: '1 Test Road' } }] },
  })
  await linkSalesChannelsToStockLocationWorkflow(container).run({ input: { id: location.id, add: [channel.id] } })
  const fulfillment = container.resolve(Modules.FULFILLMENT)
  const set = await fulfillment.createFulfillmentSets({
    name: 'Synthetic USD delivery', type: 'shipping',
    service_zones: [{ name: 'Philippines', geo_zones: [{ country_code: 'ph', type: 'country' }] }],
  })
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  await link.create([
    { [Modules.STOCK_LOCATION]: { stock_location_id: location.id }, [Modules.FULFILLMENT]: { fulfillment_provider_id: 'manual_manual' } },
    { [Modules.STOCK_LOCATION]: { stock_location_id: location.id }, [Modules.FULFILLMENT]: { fulfillment_set_id: set.id } },
  ])
  await createShippingOptionsWorkflow(container).run({ input: [{
    name: 'Simulated shipping', price_type: 'flat', provider_id: 'manual_manual',
    service_zone_id: set.service_zones[0].id, shipping_profile_id: profile.id,
    type: { label: 'Standard', description: 'Synthetic delivery', code: 'standard' },
    prices: [{ currency_code: 'usd', amount: 2.5 }],
    rules: [{ attribute: 'enabled_in_store', value: 'true', operator: 'eq' },
      { attribute: 'is_return', value: 'false', operator: 'eq' }],
  }] })
  await createProductsWorkflow(container).run({ input: { products: ['usd', 'php'].map(currency => ({
    title: 'Receipt fixture ' + currency.toUpperCase(), handle: 'receipt-fixture-' + currency, status: ProductStatus.PUBLISHED,
    metadata: { source: 'direct', synthetic: true }, shipping_profile_id: profile.id,
    sales_channels: [{ id: channel.id }], options: [{ title: 'Finish', values: ['Natural'] }],
    variants: [{ title: 'Natural', sku: 'C1-RECEIPT-' + currency.toUpperCase(), options: { Finish: 'Natural' },
      manage_inventory: true, prices: [{ currency_code: currency, amount: currency === 'usd' ? 12.34 : 450 }] }],
  })) } })
  const inventory = await db('inventory_item').whereIn('sku', ['C1-RECEIPT-USD', 'C1-RECEIPT-PHP']).select('id')
  assert.equal(inventory.length, 2)
  await createInventoryLevelsWorkflow(container).run({ input: { inventory_levels: inventory.map(item => ({
    location_id: location.id, stocked_quantity: 12, inventory_item_id: item.id,
  })) } })
}
