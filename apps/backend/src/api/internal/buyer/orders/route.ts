import { createHmac, timingSafeEqual } from 'node:crypto'
import type { MedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import type { OrderDTO } from '@medusajs/framework/types'
import { MedusaError } from '@medusajs/framework/utils'
import { z } from '@medusajs/framework/zod'
import { getOrderDetailWorkflow, getOrdersListWorkflow } from '@medusajs/medusa/core-flows'
import { buyerOrderFields, projectBuyerOrders } from '../../../store/orders/access'
import { boundCustomer } from './binding'
import { detailFields, detailOf } from './detail'

const pageSize = 10
const lastOffset = 990
const fields = [...buyerOrderFields, 'created_at']

const base = {
  iss:z.string().max(250), sub:z.string().min(1).max(160).regex(/^[\u0021-\u007e]+$/),
  aud:z.literal('merqloom:buyer'),
  store:z.string().regex(/^store_[A-Za-z0-9]{1,100}$/),
  channel:z.string().regex(/^sc_[A-Za-z0-9]{1,100}$/),
  nonce:z.string().regex(/^[a-f0-9]{64}$/), exp:z.number().int().safe(),
}
// What is asked for is inside the signature. There is no customer id and no email to pass in.
const assertion = z.discriminatedUnion('purpose', [
  z.object({ ...base, purpose:z.literal('orders'), offset:z.number().int().min(0).max(lastOffset).multipleOf(pageSize) }).strict(),
  z.object({ ...base, purpose:z.literal('order'), order:z.string().regex(/^order_[A-Za-z0-9]{1,100}$/) }).strict(),
])

function verified(header:string | undefined) {
  const secret = process.env.MERQLOOM_C1_BINDING_SECRET
  if (!secret || !/^[a-f0-9]{64}$/.test(secret) || !header || header.length > 2048) return null
  const parts = /^Merqloom-Buyer v1\.([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(header)
  if (!parts) return null
  const [, encoded, mac] = parts
  const expected = createHmac('sha256', Buffer.from(secret, 'hex')).update('v1.' + encoded).digest()
  if (!timingSafeEqual(expected, Buffer.from(mac, 'hex'))) return null
  try {
    const decoded = Buffer.from(encoded, 'base64url')
    if (decoded.toString('base64url') !== encoded) return null
    const result = assertion.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(decoded)))
    if (!result.success) return null
    const value = result.data
    const now = Math.floor(Date.now() / 1000)
    if (value.iss !== process.env.MERQLOOM_C1_BINDING_ISSUER ||
      value.store !== process.env.MERQLOOM_C1_BINDING_STORE || value.channel !== process.env.MERQLOOM_C1_BINDING_CHANNEL ||
      value.exp <= now || value.exp > now + 60) return null
    return value
  } catch { return null }
}

type Found = Pick<OrderDTO, 'id' | 'display_id' | 'currency_code' | 'total' | 'status' | 'sales_channel_id' | 'created_at'>

async function shown(req:MedusaRequest, orders:Found[]) {
  const dates = new Map(orders.map(order => [order.id, new Date(order.created_at).toISOString()]))
  return (await projectBuyerOrders(req.scope, orders)).map(order => ({ ...order, created_at:dates.get(order.id) }))
}

export async function POST(req:MedusaRequest, res:MedusaResponse) {
  res.setHeader('Cache-Control', 'private, no-store')
  // One answer for every refusal, so another buyer's order looks the same as one that does not exist.
  const deny = (status:404 | 503 = 404) => res.status(status).json({ code:'BUYER_BINDING_UNAVAILABLE' })
  if (process.env.MERQLOOM_C1_BINDING_PROOF !== 'yes' ||
    process.env.MERQLOOM_C1_BINDING_DATABASE_URL !== process.env.DATABASE_URL ||
    !z.object({}).strict().safeParse(req.body).success) return deny()
  const identity = verified(req.get('authorization'))
  if (!identity) return deny()
  try {
    const customer = await boundCustomer(req.scope, identity)
    if (!customer) return deny()
    const filters = { customer_id:customer, is_draft_order:false, sales_channel_id:[identity.channel] }

    if (identity.purpose === 'order') {
      // B3: the detail reads the native items, address and fulfillments too (detail.ts); the list stays light.
      const { result } = await getOrderDetailWorkflow(req.scope).run({ input:{ order_id:identity.order, filters, fields:[...fields, ...detailFields] } })
      const found = result as unknown as Found
      if (found.sales_channel_id !== identity.channel) return deny()
      const [order] = await shown(req, [found])
      return order ? res.json({ order:{ ...order, ...detailOf(result as never) } }) : deny()
    }

    const { result } = await getOrdersListWorkflow(req.scope).run({ input:{ fields,
      variables:{ filters, skip:identity.offset, take:pageSize, order:{ created_at:'DESC' } } } })
    if (Array.isArray(result)) return deny(503)
    const { rows, metadata } = result
    return res.json({ orders:await shown(req, rows as unknown as Found[]), count:metadata.count, offset:metadata.skip, limit:metadata.take })
  } catch (error) {
    // A failed workflow rethrows a plain object, so the type is read without an instanceof check.
    return deny((error as { type?:unknown } | null)?.type === MedusaError.Types.NOT_FOUND ? 404 : 503)
  }
}
