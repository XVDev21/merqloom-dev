import type { MedusaContainer } from '@medusajs/framework'
import type { BigNumberInput } from '@medusajs/framework/types'
import { MathBN, MedusaError } from '@medusajs/framework/utils'
import { getSupplierEligibility } from './eligibility'
import { database, type Database } from './import-audit'
import { singleManagedItem } from './native-inventory'
import { supplierRoutingProofEnabled } from './routing-proof-target'

export const proofChannelName = 'MQ-203a supplier routing proof'

export async function proofChannelForLocation(db: Database, locationId: string) {
  if (!supplierRoutingProofEnabled()) return undefined
  const channels = await db('sales_channel_stock_location').where({ stock_location_id: locationId })
    .whereNull('deleted_at').select('sales_channel_id')
  if (channels.length !== 1) return undefined
  const channel = await db('sales_channel').where({ id: channels[0].sales_channel_id, name: proofChannelName, is_disabled: false })
    .whereNull('deleted_at').select('id').first<{ id: string }>()
  if (!channel) return undefined
  const locations = await db('sales_channel_stock_location').where({ sales_channel_id: channel.id })
    .whereNull('deleted_at').select('stock_location_id')
  if (locations.length === 1 && locations[0].stock_location_id === locationId) return channel.id
}

export type RoutingLine = { variant_id?: string | null; quantity: BigNumberInput }

const unavailable = () => new MedusaError(MedusaError.Types.INVALID_DATA, 'Supplier stock is unavailable.')
const wrongSource = () => new MedusaError(MedusaError.Types.INVALID_DATA, 'Use a separate cart for supplier products.')

export async function validateSupplierProofReplay(db: Database, cartId: string, channelId: string, completed: boolean) {
  const links = await db('order_cart as link').where({ 'link.cart_id': cartId }).whereNull('link.deleted_at')
    .whereExists(db('sales_channel').where({ id: channelId, name: proofChannelName }).whereNull('deleted_at'))
    .select('link.order_id')
  if (!links.length) return false

  const authorization = completed && links.length === 1 && await db('order as o')
    .join('order_payment_collection as op', 'op.order_id', 'o.id')
    .join('payment as p', 'p.payment_collection_id', 'op.payment_collection_id')
    .join('payment_session as ps', 'ps.id', 'p.payment_session_id')
    .where({ 'o.id': links[0].order_id, 'ps.status': 'authorized',
      'p.provider_id': 'pp_system_default', 'ps.provider_id': 'pp_system_default' })
    .whereNull('o.deleted_at').whereNull('op.deleted_at').whereNull('p.deleted_at').whereNull('ps.deleted_at')
    .whereNull('p.canceled_at').first('p.id')
  if (!authorization) {
    throw new MedusaError(MedusaError.Types.CONFLICT, 'Supplier order completion is uncertain.')
  }
  return true
}

export async function validateSupplierProofCart(container: MedusaContainer, channelId: string | null | undefined, lines: RoutingLine[]) {
  if (!supplierRoutingProofEnabled() || !lines.length) return
  const db = database(container)
  const variantIds = [...new Set(lines.map(line => line.variant_id).filter((id): id is string => Boolean(id)))]
  const variants = await db('product_variant as v').join('product as p', 'p.id', 'v.product_id')
    .whereIn('v.id', variantIds).whereNull('v.deleted_at').whereNull('p.deleted_at')
    .select('v.id', 'v.sku', 'v.allow_backorder', 'p.metadata')
  const supplierVariants = variants.filter(item => item.metadata?.source === 'supplier')
  const channel = channelId ? await db('sales_channel').where({ id: channelId }).whereNull('deleted_at').first() : undefined
  const supplierChannel = channel?.name === proofChannelName
  if (!supplierVariants.length && !supplierChannel) return
  if (!supplierChannel || supplierVariants.length !== 1 || lines.some(line => line.variant_id !== supplierVariants[0].id)) {
    throw wrongSource()
  }

  const variant = supplierVariants[0]
  if (variant.sku !== 'MQ-SUPPLIER-POUCH' || variant.metadata?.synthetic !== true || variant.allow_backorder) throw unavailable()
  const quantities = lines.map(line => MathBN.convert(line.quantity))
  const amount = quantities.reduce((sum, quantity) => sum + quantity.toNumber(), 0)
  if (!Number.isSafeInteger(amount) || quantities.some(quantity => !quantity.isInteger() || !quantity.isPositive())) {
    throw unavailable()
  }
  const mapping = await db('supplier_mapping as m').join('supplier as s', 's.id', 'm.supplier_id')
    .where({ 's.code': 'fictional-north', 'm.external_sku': 'POUCH-NATURAL' })
    .whereNull('m.deleted_at').whereNull('s.deleted_at').select('m.id', 'm.supplier_id').first()
  const location = await db('stock_location').where({ name: 'Fictional North supplier stock' }).whereNull('deleted_at')
    .whereRaw("metadata->>'supplier_code' = ? and metadata->>'synthetic' = ?", ['fictional-north', 'true']).select('id')
  if (!mapping || location.length !== 1 || await proofChannelForLocation(db, location[0].id) !== channelId) throw unavailable()

  const nativeLink = await db('product_product_variant_supplier_supplier_mapping').where({
    supplier_mapping_id: mapping.id, product_variant_id: variant.id,
  }).whereNull('deleted_at').first()
  if (!nativeLink) throw unavailable()
  const decision = await getSupplierEligibility(container, { supplierId: mapping.supplier_id, mappingId: mapping.id })
  if (!decision.eligible) throw unavailable()
  const itemId = await singleManagedItem(db, variant.id)
  if (!itemId) throw unavailable()
  const levels = await db('inventory_level').where({ inventory_item_id: itemId, location_id: location[0].id })
    .whereNull('deleted_at').select('stocked_quantity', 'reserved_quantity')
  if (levels.length !== 1) throw unavailable()
  const available = Number(levels[0].stocked_quantity) - Number(levels[0].reserved_quantity)
  if (!Number.isSafeInteger(available) || available < amount) throw unavailable()
}
