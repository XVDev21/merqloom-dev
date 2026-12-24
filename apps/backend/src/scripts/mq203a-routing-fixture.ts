import assert from 'node:assert/strict'
import type { MedusaContainer } from '@medusajs/framework'
import type { IFulfillmentModuleService } from '@medusajs/framework/types'
import { ContainerRegistrationKeys, MedusaError, Modules } from '@medusajs/framework/utils'
import {
  completeCartWorkflow,
  createApiKeysWorkflow, createSalesChannelsWorkflow, createShippingOptionsWorkflow,
  linkProductsToSalesChannelWorkflow, linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
} from '@medusajs/medusa/core-flows'
import { proofProfile } from '../modules/proof-profile'
import { database } from '../modules/supplier/import-audit'
import { proofChannelName } from '../modules/supplier/routing-proof'
import { startSupplierImport } from '../workflows/import-supplier-csv'
import { proofDatabaseNames, requireProofDatabase, supplierDispatchProofEnabled, supplierMerchantRetryEnabled } from '../modules/supplier/routing-proof-target'
import { completeSupplierProofCart } from '../modules/supplier/proof-checkout'
import { dispatchSupplierProofOrder, merchantRetries, reconcileSupplierProofDispatch } from '../modules/supplier/proof-dispatch'
import supplierProofDispatch from '../subscribers/supplier-proof-dispatch'
import reconcileSupplierImport from './reconcile-supplier-import'

export default async function routingFixture({ container }: { container: MedusaContainer }) {
  requireProofDatabase(process.env)
  const db = database(container)
  const { rows } = await db.raw('select current_database() as database')
  assert.ok(proofDatabaseNames().includes(rows[0]?.database), 'verify the connected database before any fixture writes')
  const action = process.env.MQ203A_FIXTURE_ACTION
  if (action === 'init-operation') {
    await db.raw(`create table supplier_proof_operation (
      supplier_id text primary key references supplier (id) on update cascade,
      id uuid not null unique,
      kind text not null check (kind in ('checkout', 'import', 'reconcile', 'dispatch')),
      target text not null,
      stock_expired boolean not null default false,
      started_at timestamptz not null default now()
    )`)
    if (supplierDispatchProofEnabled()) await db.raw(`create table supplier_proof_dispatch (
      order_id text primary key,
      supplier_id text not null references supplier (id),
      request_key text not null unique,
      payload jsonb not null,
      digest text not null,
      fulfillment_id text unique,
      status text not null default 'pending' check (status in ('pending', 'accepted', 'failed')),
      attempts integer not null default 0 check (attempts between 0 and 3),
      lease_token uuid,
      lease_until timestamptz,
      next_attempt_at timestamptz not null default now(),
      receipt_reference text unique,
      error_code text,
      created_at timestamptz not null default now(),
      check ((lease_token is null) = (lease_until is null)),
      check ((status = 'accepted') = (receipt_reference is not null))
    );
    create table supplier_proof_dispatch_attempt (
      request_key text not null references supplier_proof_dispatch (request_key),
      number integer not null check (number between 1 and 3),
      digest text not null,
      outcome text not null check (outcome in ('started', 'retryable', 'rejected', 'acknowledged')),
      receipt jsonb,
      error_code text,
      created_at timestamptz not null default now(),
      primary key (request_key, number),
      check ((outcome = 'acknowledged') = (receipt is not null))
    );
    create unique index supplier_proof_dispatch_ack_once on supplier_proof_dispatch_attempt (request_key)
      where receipt is not null;
    create table supplier_proof_dispatch_cursor (
      supplier_id text primary key references supplier (id),
      after_order_id text not null,
      ceiling_order_id text not null
    );`)
    if (supplierDispatchProofEnabled() && supplierMerchantRetryEnabled()) await db.raw(`create table ?? (
      request_key text not null references supplier_proof_dispatch (request_key),
      attempt integer not null check (attempt between 1 and 2),
      actor_id text not null,
      idempotency_key text not null,
      reason text not null check (reason = 'TRANSIENT_TRANSPORT'),
      outcome text not null check (outcome = 'queued'),
      created_at timestamptz not null default clock_timestamp(),
      primary key (request_key, attempt),
      unique (actor_id, idempotency_key)
    )`, [merchantRetries])
    return
  }
  if (action === 'profile') {
    // C5b-0: which proof profile this process resolves (default, combined or refused).
    console.log(JSON.stringify({ profile: await proofProfile(container) }))
    return
  }
  if (action === 'dispatch-scan') {
    assert.ok(supplierDispatchProofEnabled())
    await reconcileSupplierProofDispatch(container, process.env.MQ203B_SCAN_FIRST === 'yes' ? 1 : undefined)
    return
  }
  if (action === 'dispatch' || action === 'dispatch-event') {
    assert.ok(supplierDispatchProofEnabled())
    const orderId = process.env.MQ203B_PROOF_ORDER_ID ?? ''
    assert.match(orderId, /^order_[A-Za-z0-9]+$/)
    if (action === 'dispatch-event') {
      await supplierProofDispatch({ container, event: { name: 'order.placed', data: { id: orderId } }, pluginOptions: {} })
      return
    }
    const failure = process.env.MQ203B_DISPATCH_FAILURE
    const submit = failure === 'transient' ? () => { throw new Error('Synthetic transport failure') }
      : failure === 'permanent' ? () => ({ ok: false as const, reason: 'UNKNOWN_SKU' as const }) : undefined
    const status = await dispatchSupplierProofOrder(container, orderId, submit)
    assert.ok((process.env.MQ203B_EXPECT_STATE ?? 'accepted').split(',').includes(status), `supplier dispatch status: ${status}`)
    return
  }
  if (action === 'infrastructure') {
    const { modules } = container.resolve<{ modules: Record<string, { resolve?: string; options?: { providers?: { resolve?: string }[] } }> }>(ContainerRegistrationKeys.CONFIG_MODULE)
    for (const name of [Modules.WORKFLOW_ENGINE, Modules.EVENT_BUS, Modules.LOCKING]) {
      const definition = modules[name]
      const service = container.resolve<object>(name)
      console.log(JSON.stringify({ name, module: definition?.resolve, providers: definition?.options?.providers?.map(provider => provider.resolve), service: service.constructor.name }))
    }
    return
  }
  if (action === 'validate-direct-channel') {
    const id = process.env.MQ203A_CART_ID ?? ''
    const claimedChannel = process.env.MQ203A_EXPECT_DIRECT_CHANNEL ?? ''
    const cart = await db('cart as c').join('sales_channel as s', 's.id', 'c.sales_channel_id')
      .where({'c.id':id, 's.name':'Default Sales Channel'}).whereNull('c.deleted_at').first('c.sales_channel_id')
    assert.ok(cart && claimedChannel !== cart.sales_channel_id, 'expected a synthetic direct cart and a different channel')
    assert.match(claimedChannel, /^sc_[A-Za-z0-9]+$/)
    const input = {id, merqloom_sales_channel_id:claimedChannel}
    await assert.rejects(completeCartWorkflow(container).run({input}),
      {type:MedusaError.Types.NOT_FOUND}, 'a changed channel is rejected by the locked native workflow')
    return
  }
  const supplier = await db('supplier').where({ code: 'fictional-north' }).whereNull('deleted_at').first()
  assert.ok(supplier)
  if (action === 'complete' || action === 'coordinate-complete') {
    const cartId = process.env.MQ203A_CART_ID ?? ''
    const cart = await db('cart as c').join('sales_channel as s', 's.id', 'c.sales_channel_id')
      .where({ 'c.id': cartId, 's.name': proofChannelName })
      .whereNull('c.deleted_at').whereNull('s.deleted_at').first('c.id', 'c.customer_id', 'c.sales_channel_id')
    assert.ok(cart, 'only a dedicated supplier proof cart can be completed by the fixture')
    if (action === 'complete') {
      await assert.rejects(completeCartWorkflow(container).run({ input: { id: cart.id } }),
        { type: MedusaError.Types.CONFLICT }, 'uncoordinated direct workflow is rejected')
    } else {
      await completeSupplierProofCart(container, { cartId: cart.id, customerId: cart.customer_id, channels: [cart.sales_channel_id] })
    }
    return
  }
  if (action === 'reconcile') {
    if (process.env.MQ203A_EXPECT_BUSY === 'yes') {
      await assert.rejects(reconcileSupplierImport({ container }), { type: MedusaError.Types.CONFLICT })
    } else {
      await reconcileSupplierImport({ container })
    }
    return
  }
  if (action === 'import') {
    const key = process.env.MQ203A_IMPORT_KEY
    const quantity = process.env.MQ203A_IMPORT_QUANTITY
    assert.match(key ?? '', /^routing-[a-z0-9-]+$/)
    assert.match(quantity ?? '', /^\d+$/)
    const csv = `external_sku,variant_sku,quantity,observed_at\nPOUCH-NATURAL,MQ-SUPPLIER-POUCH,${quantity},${new Date().toISOString()}\n`
    const result = await startSupplierImport(container, { supplierId: supplier.id, idempotencyKey: key, csv })
    if (process.env.MQ203A_EXPECT_BUSY === 'yes') {
      assert.equal(result.httpStatus, 409)
      assert.equal(result.error?.code, 'SUPPLIER_OPERATION_BUSY')
      return
    }
    if (result.run?.status !== 'succeeded') {
      console.log(JSON.stringify({ event: 'proof_import_rejected', status: result.httpStatus,
        code: result.run?.error?.code ?? result.error?.code ?? 'UNKNOWN' }))
    }
    assert.equal(result.run?.status, 'succeeded', result.run?.error?.code ?? result.error?.code)
    return
  }

  assert.equal(action, 'link')
  const location = await db('stock_location').where({ name: 'Fictional North supplier stock' }).whereNull('deleted_at').first()
  const pouch = await db('product_variant').where({ sku: 'MQ-SUPPLIER-POUCH' }).whereNull('deleted_at').first()
  assert.ok(location && pouch)
  const profile = await db('product_shipping_profile').where({ product_id: pouch.product_id }).whereNull('deleted_at').first()
  assert.ok(profile)
  const { result: [channel] } = await createSalesChannelsWorkflow(container).run({
    input: { salesChannelsData: [{ name: proofChannelName }] },
  })
  const { result: [key] } = await createApiKeysWorkflow(container).run({
    input: { api_keys: [{ title: 'MQ-203a supplier proof key', type: 'publishable', created_by: '' }] },
  })
  await linkSalesChannelsToApiKeyWorkflow(container).run({ input: { id: key.id, add: [channel.id] } })
  await linkProductsToSalesChannelWorkflow(container).run({ input: { id: channel.id, add: [pouch.product_id] } })
  await linkSalesChannelsToStockLocationWorkflow(container).run({ input: { id: location.id, add: [channel.id] } })

  const fulfillment = container.resolve<IFulfillmentModuleService>(Modules.FULFILLMENT)
  const set = await fulfillment.createFulfillmentSets({
    name: 'MQ-203a supplier delivery', type: 'shipping',
    service_zones: [{ name: 'Philippines supplier proof', geo_zones: [{ country_code: 'ph', type: 'country' }] }],
  })
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  await link.create([
    { [Modules.STOCK_LOCATION]: { stock_location_id: location.id }, [Modules.FULFILLMENT]: { fulfillment_set_id: set.id } },
    { [Modules.STOCK_LOCATION]: { stock_location_id: location.id }, [Modules.FULFILLMENT]: { fulfillment_provider_id: 'manual_manual' } },
  ])
  await createShippingOptionsWorkflow(container).run({
    input: [{
      name: 'Simulated supplier shipping', price_type: 'flat', provider_id: 'manual_manual',
      service_zone_id: set.service_zones[0].id, shipping_profile_id: profile.shipping_profile_id,
      type: { label: 'Supplier proof', description: 'Simulated supplier delivery.', code: 'supplier-proof' },
      prices: [{ currency_code: 'php', amount: 10 }],
      rules: [
        { attribute: 'enabled_in_store', value: 'true', operator: 'eq' },
        { attribute: 'is_return', value: 'false', operator: 'eq' },
      ],
    }],
  })
}
