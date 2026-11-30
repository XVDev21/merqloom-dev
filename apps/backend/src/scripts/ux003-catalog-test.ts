import assert from 'node:assert/strict'
import type { MedusaContainer } from '@medusajs/framework'
import { Client } from '@medusajs/framework/pg'
import { Modules, ProductStatus } from '@medusajs/framework/utils'
import { createCollectionsWorkflow, createProductsWorkflow, deleteInventoryLevelsWorkflow, updateCollectionsWorkflow, updateInventoryLevelsWorkflow, updateProductsWorkflow, updateProductVariantsWorkflow } from '@medusajs/medusa/core-flows'
import { applyDemoCatalog } from './ux003-demo-catalog'

const expected = [
  {handle:'cable-keeper', sku:'MQ-UX003-CABLE-KEEPER', finish:'Natural ash', material:'Ash', dimensions:[100,28,15], price:190, stock:10},
  {handle:'felt-desk-mat', sku:'MQ-UX003-DESK-MAT', finish:'Charcoal', material:'Felt', dimensions:[600,300,3], price:690, stock:8},
  {handle:'pen-rest', sku:'MQ-UX003-PEN-REST', finish:'Walnut finish', material:'Birch', dimensions:[180,32,17], price:290, stock:10},
  {handle:'monitor-riser', sku:'MQ-UX003-MONITOR-RISER', finish:'Natural birch', material:'Birch', dimensions:[500,220,90], price:1290, stock:6},
]

export default async function verify({container}: {container:MedusaContainer}) {
  const url = new URL(process.env.DATABASE_URL ?? '')
  if (process.env.UX003_TEST_DISPOSABLE !== 'yes' || !['127.0.0.1', 'localhost'].includes(url.hostname) ||
      !process.env.UX003_TEST_DATABASE || url.pathname.slice(1) !== process.env.UX003_TEST_DATABASE) {
    throw new Error('UX-003 fixture tests require an explicitly identified disposable loopback database.')
  }
  const db = new Client({connectionString:process.env.DATABASE_URL})
  await db.connect()
  try {
    const database = await db.query('select current_database() as name')
    assert.equal(database.rows[0].name, process.env.UX003_TEST_DATABASE)
    const stores = await container.resolve(Modules.STORE).listStores()
    assert.equal(stores.length, 1)
    const store = stores[0]
    const options = {storeId:store.id, confirmation:'workspace-essentials'}
    const snapshot = async (skus:string[]) => (await db.query(`
      select p.id product_id, p.handle, p.title, p.description, p.material, p.length, p.width, p.height, p.collection_id, p.metadata, p.updated_at product_updated,
             v.id variant_id, v.sku, v.title finish, v.manage_inventory, v.allow_backorder, v.updated_at variant_updated,
             i.id item_id, l.id level_id, l.location_id, l.stocked_quantity::int stock, l.reserved_quantity::int reserved,
             l.updated_at level_updated, price.id price_id, price.amount::int price, price.updated_at price_updated
      from product p join product_variant v on v.product_id=p.id and v.deleted_at is null
      join product_variant_inventory_item vi on vi.variant_id=v.id and vi.deleted_at is null
      join inventory_item i on i.id=vi.inventory_item_id and i.deleted_at is null
      join inventory_level l on l.inventory_item_id=i.id and l.deleted_at is null
      join product_variant_price_set vp on vp.variant_id=v.id and vp.deleted_at is null
      join price on price.price_set_id=vp.price_set_id and price.currency_code='php' and price.deleted_at is null
      where p.deleted_at is null and v.sku=any($1) order by v.sku`, [skus])).rows
    const directSkus = ['MQ-DIRECT-TRAY','MQ-DIRECT-TRAY-WALNUT','MQ-SUPPLIER-POUCH']
    const before = await snapshot(directSkus)
    assert.equal(before.length, 3)
    const orderCount = async () => (await db.query('select count(*)::int count from "order"')).rows[0].count
    const orders = await orderCount()
    await assert.rejects(applyDemoCatalog(container, {storeId:store.id, confirmation:''}))
    await assert.rejects(applyDemoCatalog(container, {storeId:'store_unknown', confirmation:'workspace-essentials'}))
    assert.deepEqual(await snapshot(directSkus), before)

    const {result:[conflict]} = await createProductsWorkflow(container).run({input:{products:[{
      title:'Unrelated fixture conflict', handle:'cable-keeper', status:ProductStatus.DRAFT,
      options:[{title:'Finish', values:['Natural']}], variants:[{title:'Natural', sku:'UX003-TEST-OTHER', options:{Finish:'Natural'}, manage_inventory:false}],
    }]}})
    await assert.rejects(applyDemoCatalog(container, options), /conflict/i)
    assert.equal((await db.query("select count(*)::int count from product_collection where handle='workspace-essentials' and deleted_at is null")).rows[0].count, 0)
    await updateProductsWorkflow(container).run({input:{selector:{id:conflict.id}, update:{handle:'ux003-test-foreign'}}})

    const {result:[foreignCollection]} = await createCollectionsWorkflow(container).run({input:{collections:[{
      title:'Unrelated collection',handle:'workspace-essentials',
    }]}})
    await assert.rejects(applyDemoCatalog(container, options), /conflict/i)
    await updateCollectionsWorkflow(container).run({input:{selector:{id:foreignCollection.id},update:{handle:'ux003-test-foreign'}}})
    await createProductsWorkflow(container).run({input:{products:[{
      title:'Unrelated SKU conflict',handle:'ux003-test-sku',status:ProductStatus.DRAFT,
      options:[{title:'Finish',values:['Natural']}],variants:[{title:'Natural',sku:'MQ-UX003-DESK-MAT',
        options:{Finish:'Natural'},manage_inventory:false}],
    }]}})
    await assert.rejects(applyDemoCatalog(container, options), /conflict/i)
    await updateProductVariantsWorkflow(container).run({input:{selector:{sku:'MQ-UX003-DESK-MAT'},update:{sku:'UX003-TEST-OTHER-SKU'}}})
    assert.deepEqual(await snapshot(directSkus), before)
    assert.equal(await orderCount(), orders)

    // Simulate interruption after an owned collection and product exist, but before stock initialization.
    const {result:[collection]} = await createCollectionsWorkflow(container).run({input:{collections:[{
      title:'Workspace essentials',handle:'workspace-essentials',metadata:{ux003_fixture:'workspace-essentials-v1'},
    }]}})
    const {data:[profile]} = await container.resolve('query').graph({entity:'shipping_profile',fields:['id']})
    await createProductsWorkflow(container).run({input:{products:[{
      title:'Cable keeper',handle:'cable-keeper',description:'Ash cable keeper, 100 × 28 × 15 mm.',
      status:ProductStatus.PUBLISHED, material:'Ash',length:100,width:28,height:15,collection_id:collection.id,
      sales_channels:[{id:store.default_sales_channel_id!}],shipping_profile_id:profile.id,
      metadata:{source:'direct',synthetic:true,ux003_fixture:'workspace-essentials-v1',ux003_stock_initialized:false},
      options:[{title:'Finish',values:['Natural ash']}],variants:[{title:'Natural ash',sku:'MQ-UX003-CABLE-KEEPER',
        options:{Finish:'Natural ash'},manage_inventory:true,allow_backorder:false,prices:[{currency_code:'php',amount:190}]}],
    }]}})
    await applyDemoCatalog(container, options)
    const skus = expected.map(item => item.sku)
    const initial = await snapshot(skus)
    assert.equal(initial.length, 4)
    for (const item of expected) {
      const row = initial.find(value => value.sku === item.sku)
      assert.ok(row, item.sku)
      assert.equal(row.handle, item.handle)
      assert.equal(row.finish, item.finish)
      assert.equal(row.material, item.material)
      assert.deepEqual([row.length,row.width,row.height], item.dimensions)
      assert.equal(row.price, item.price)
      assert.equal(row.stock, item.stock)
      assert.equal(row.reserved, 0)
      assert.equal(row.manage_inventory, true)
      assert.equal(row.allow_backorder, false)
      assert.equal(row.metadata?.source, 'direct')
      assert.ok(row.collection_id)
      assert.equal(row.location_id, before.find(value => value.sku === 'MQ-DIRECT-TRAY').location_id)
    }
    assert.equal(new Set(initial.map(row => row.collection_id)).size, 1)
    const trayProfile = await db.query('select shipping_profile_id from product_shipping_profile where product_id=$1 and deleted_at is null',
      [before.find(value => value.sku === 'MQ-DIRECT-TRAY').product_id])
    assert.equal(trayProfile.rowCount, 1)
    const links = await db.query(`select c.product_id, c.sales_channel_id, s.shipping_profile_id
      from product_sales_channel c join product_shipping_profile s on s.product_id=c.product_id and s.deleted_at is null
      where c.product_id=any($1) and c.deleted_at is null`, [initial.map(row => row.product_id)])
    assert.equal(links.rowCount, 4)
    for (const row of links.rows) {
      assert.equal(row.sales_channel_id, store.default_sales_channel_id)
      assert.equal(row.shipping_profile_id, trayProfile.rows[0].shipping_profile_id)
    }
    await applyDemoCatalog(container, options)
    assert.deepEqual(await snapshot(skus), initial, 'completed replay must not change IDs, prices, stock or timestamps')
    assert.deepEqual(await snapshot(directSkus), before)
    assert.equal(await orderCount(), orders)

    const changed = initial.find(row => row.sku === 'MQ-UX003-DESK-MAT')!
    await updateProductsWorkflow(container).run({input:{selector:{id:changed.product_id}, update:{description:'Merchant-edited demo description.'}}})
    await updateInventoryLevelsWorkflow(container).run({input:{updates:[{id:changed.level_id, inventory_item_id:changed.item_id, location_id:changed.location_id, stocked_quantity:7}]}})
    const edited = await snapshot(skus)
    await applyDemoCatalog(container, options)
    assert.deepEqual(await snapshot(skus), edited, 'replay must preserve merchant edits and inventory history')
    assert.deepEqual(await snapshot(directSkus), before)
    assert.equal(await orderCount(), orders)
    const removed = initial.find(row => row.sku === 'MQ-UX003-PEN-REST')!
    await updateProductsWorkflow(container).run({input:{selector:{id:removed.product_id},update:{metadata:{
      ...removed.metadata, ux003_stock_initialized:false,
    }}}})
    await deleteInventoryLevelsWorkflow(container).run({input:{id:[removed.level_id],force:true}})
    const history = async () => (await db.query('select id, deleted_at from inventory_level where inventory_item_id=$1 order by id',[removed.item_id])).rows
    const deleted = await history()
    assert.equal(deleted.length, 1)
    assert.ok(deleted[0].deleted_at)
    await applyDemoCatalog(container, options)
    assert.deepEqual(await history(), deleted, 'a removed historical level must not be recreated')
    assert.deepEqual(await snapshot(directSkus), before)
    assert.equal(await orderCount(), orders)
    await container.resolve(Modules.PRODUCT).deleteProductCollections([collection.id])
    const remaining = await snapshot(skus)
    await applyDemoCatalog(container, options)
    assert.equal((await db.query("select count(*)::int count from product_collection where handle='workspace-essentials' and deleted_at is null")).rows[0].count, 0,
      'a merchant-removed collection must not be recreated on a completed replay')
    assert.deepEqual(await snapshot(skus), remaining)
    console.log('UX003_CATALOG_TEST_PASSED: target guard, handle/SKU/collection conflicts, partial recovery, replay, edits and deleted stock history')
  } finally { await db.end() }
}
