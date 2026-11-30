import type { MedusaContainer } from '@medusajs/framework'
import { Client } from '@medusajs/framework/pg'
import { ContainerRegistrationKeys, MedusaError, Modules, ProductStatus } from '@medusajs/framework/utils'
import { createCollectionsWorkflow, createInventoryLevelsWorkflow, createProductsWorkflow, updateProductsWorkflow } from '@medusajs/medusa/core-flows'

const marker = 'workspace-essentials-v1'
const products = [
  {title:'Cable keeper', handle:'cable-keeper', sku:'MQ-UX003-CABLE-KEEPER', finish:'Natural ash', material:'Ash', length:100, width:28, height:15, amount:190, stock:10, description:'Ash cable keeper, 100 × 28 × 15 mm.'},
  {title:'Felt desk mat', handle:'felt-desk-mat', sku:'MQ-UX003-DESK-MAT', finish:'Charcoal', material:'Felt', length:600, width:300, height:3, amount:690, stock:8, description:'Felt desk mat, 600 × 300 × 3 mm.'},
  {title:'Pen rest', handle:'pen-rest', sku:'MQ-UX003-PEN-REST', finish:'Walnut finish', material:'Birch', length:180, width:32, height:17, amount:290, stock:10, description:'Birch pen rest with a Walnut finish, 180 × 32 × 17 mm.'},
  {title:'Monitor riser', handle:'monitor-riser', sku:'MQ-UX003-MONITOR-RISER', finish:'Natural birch', material:'Birch', length:500, width:220, height:90, amount:1290, stock:6, description:'Birch monitor riser, 500 × 220 × 90 mm.'},
] as const

type Options = {storeId?: string; confirmation?: string}
function invalid(message:string):never { throw new MedusaError(MedusaError.Types.INVALID_DATA, message) }

/** Explicitly opt in with the verified native demo Store ID; never used by migrations. */
export async function applyDemoCatalog(container:MedusaContainer, options:Options) {
  if (!/^store_[a-zA-Z0-9]+$/.test(options.storeId ?? '') || options.confirmation !== 'workspace-essentials') {
    invalid('UX-003 requires the verified demo Store ID and explicit workspace-essentials confirmation.')
  }
  if (!process.env.DATABASE_URL) invalid('UX-003 requires the configured demo database.')
  const connection = new Client({connectionString:process.env.DATABASE_URL})
  await connection.connect()
  let locked = false
  try {
    locked = (await connection.query("select pg_try_advisory_lock(hashtext('merqloom:ux003:workspace-essentials')) as acquired")).rows[0].acquired
    if (!locked) invalid('Another UX-003 fixture run is active; retry after it finishes.')
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const link = container.resolve(ContainerRegistrationKeys.LINK)
    const productService = container.resolve(Modules.PRODUCT)
    const inventory = container.resolve(Modules.INVENTORY)
    const stores = await container.resolve(Modules.STORE).listStores({id:options.storeId})
    const store = stores[0]
    if (stores.length !== 1 || !store.default_sales_channel_id) invalid('UX-003 demo Store was not identified.')
    const baseline = await productService.listProducts({handle:['desk-tray','organizer-pouch']},{relations:['variants']})
    const tray = baseline.find(item => item.handle === 'desk-tray')
    const pouch = baseline.find(item => item.handle === 'organizer-pouch')
    if (!tray || !pouch || tray.metadata?.synthetic !== true || tray.metadata?.source !== 'direct' ||
        pouch.metadata?.synthetic !== true || pouch.metadata?.source !== 'supplier' ||
        !tray.variants?.some(item => item.sku === 'MQ-DIRECT-TRAY') ||
        !tray.variants?.some(item => item.sku === 'MQ-DIRECT-TRAY-WALNUT') ||
        !pouch.variants?.some(item => item.sku === 'MQ-SUPPLIER-POUCH')) {
      invalid('UX-003 requires the accepted synthetic demo catalog.')
    }
    const regions = await container.resolve(Modules.REGION).listRegions({name:'Philippines demo'},{relations:['countries']})
    if (regions.length !== 1 || regions[0].currency_code !== 'php' || !regions[0].countries?.some(country => country.iso_2 === 'ph')) {
      invalid('UX-003 requires the seeded Philippine PHP demo region.')
    }
    const {data:locations} = await query.graph({entity:'stock_location',fields:['id'],filters:{name:'Demo warehouse'}})
    const {data:profiles} = await query.graph({entity:'shipping_profile',fields:['id']})
    if (locations.length !== 1) invalid('UX-003 requires one Demo warehouse.')
    const location = locations[0]
    const channelId = store.default_sales_channel_id
    const channelLink = await link.list({[Modules.PRODUCT]:{product_id:tray.id},[Modules.SALES_CHANNEL]:{sales_channel_id:channelId}})
    const warehouseLink = await link.list({[Modules.SALES_CHANNEL]:{sales_channel_id:channelId},[Modules.STOCK_LOCATION]:{stock_location_id:location.id}})
    const profileLinks = await Promise.all(profiles.map(async profile => ({profile, links:await link.list({
      [Modules.PRODUCT]:{product_id:tray.id},[Modules.FULFILLMENT]:{shipping_profile_id:profile.id},
    })})))
    const matchingProfiles = profileLinks.filter(item => item.links.length === 1)
    if (channelLink.length !== 1 || warehouseLink.length !== 1 || matchingProfiles.length !== 1) {
      invalid('UX-003 requires the demo tray channel, warehouse and shipping profile links.')
    }
    const shippingProfileId = matchingProfiles[0].profile.id
    const handles = products.map(item => item.handle)
    const skus = products.map(item => item.sku)
    const collections = await productService.listProductCollections({handle:'workspace-essentials'},{withDeleted:true})
    const existing = await productService.listProducts({handle:handles},{withDeleted:true})
    const variants = await productService.listProductVariants({sku:skus},{withDeleted:true})
    const items = await inventory.listInventoryItems({sku:skus},{withDeleted:true})
    if (collections.length > 1 || collections.some(item => item.deleted_at || item.metadata?.ux003_fixture !== marker)) {
      invalid('UX-003 collection ownership conflict; no records were changed.')
    }
    for (const spec of products) {
      const matches = existing.filter(item => item.handle === spec.handle)
      const matchesVariant = variants.filter(item => item.sku === spec.sku)
      const matchesItem = items.filter(item => item.sku === spec.sku)
      const [product] = matches, [variant] = matchesVariant, [item] = matchesItem
      if (matches.length > 1 || matchesVariant.length > 1 || matchesItem.length > 1 ||
          product?.deleted_at || variant?.deleted_at || item?.deleted_at ||
          (product && (product.metadata?.ux003_fixture !== marker || typeof product.metadata?.ux003_stock_initialized !== 'boolean')) ||
          (!product && (variant || item)) || (product && (!variant || !item || variant.product_id !== product.id))) {
        invalid('UX-003 product, SKU or inventory ownership conflict; no records were changed.')
      }
      if (variant && item) {
        const itemLinks = await link.list({[Modules.PRODUCT]:{variant_id:variant.id},[Modules.INVENTORY]:{inventory_item_id:item.id}})
        if (itemLinks.length !== 1) invalid('UX-003 variant inventory ownership conflict; no records were changed.')
      }
    }
    const missing = products.filter(spec => !existing.some(item => item.handle === spec.handle))
    const collection = collections[0] ?? (missing.length ? (await createCollectionsWorkflow(container).run({input:{collections:[{
      title:'Workspace essentials', handle:'workspace-essentials', metadata:{ux003_fixture:marker},
    }]}})).result[0] : undefined)
    if (missing.length && !collection) invalid('UX-003 fixture collection is unavailable.')
    if (missing.length && collection) await createProductsWorkflow(container).run({input:{products:missing.map(spec => ({
      title:spec.title, handle:spec.handle, description:spec.description, status:ProductStatus.PUBLISHED,
      material:spec.material, length:spec.length, width:spec.width, height:spec.height,
      collection_id:collection.id, sales_channels:[{id:channelId}], shipping_profile_id:shippingProfileId,
      metadata:{source:'direct', synthetic:true, ux003_fixture:marker, ux003_stock_initialized:false},
      options:[{title:'Finish',values:[spec.finish]}],
      variants:[{title:spec.finish,sku:spec.sku,options:{Finish:spec.finish},manage_inventory:true,allow_backorder:false,
        prices:[{currency_code:'php',amount:spec.amount}]}],
    }))}})
    for (const spec of products) {
      const [product] = await productService.listProducts({handle:spec.handle})
      if (product.metadata?.ux003_stock_initialized === true) continue
      if (product.metadata?.ux003_fixture !== marker || product.metadata?.ux003_stock_initialized !== false) {
        invalid('UX-003 fixture state changed during the run; inspect it before retrying.')
      }
      const [item] = await inventory.listInventoryItems({sku:spec.sku})
      if (!item) invalid('UX-003 fixture inventory item is missing; inspect it before retrying.')
      // Existing or soft-deleted levels are history; never replenish them on replay.
      const levels = await inventory.listInventoryLevels({inventory_item_id:item.id},{select:['id'],take:1,withDeleted:true})
      if (!levels.length) await createInventoryLevelsWorkflow(container).run({input:{inventory_levels:[{
        location_id:location.id, inventory_item_id:item.id, stocked_quantity:spec.stock,
      }]}})
      const [current] = await productService.listProducts({id:product.id})
      if (current.metadata?.ux003_fixture !== marker || current.metadata?.ux003_stock_initialized !== false) {
        invalid('UX-003 fixture state changed during the run; inspect it before retrying.')
      }
      await updateProductsWorkflow(container).run({input:{selector:{id:product.id},update:{metadata:{
        ...current.metadata, ux003_stock_initialized:true,
      }}}})
    }
  } finally {
    if (locked) await connection.query("select pg_advisory_unlock(hashtext('merqloom:ux003:workspace-essentials'))")
    await connection.end()
  }
}

export default async function fixture({container}:{container:MedusaContainer}) {
  await applyDemoCatalog(container, {storeId:process.env.UX003_DEMO_STORE_ID, confirmation:process.env.UX003_CONFIRM})
  console.log('UX003_DEMO_CATALOG_COMPLETE')
}
