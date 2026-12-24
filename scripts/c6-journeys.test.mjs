// C6-T journey J2 and the D5 denials (docs/handoffs/C6-JOURNEYS.md). Runs only inside the worker that scripts/c6-runner.mjs
// starts, on a freshly booted profile B. J1a, J1b and the pages are browser journeys (scripts/c6-browser.js).
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { harness } from './c6-fixtures.mjs'

// The wording is the contract's D1 table: [buyer, merchant].
export const wording = {
  awaiting_payment:['Waiting for payment', 'Waiting for capture'],
  preparing:['Preparing with supplier', 'With supplier'],
  shipped:['On its way', 'Shipped'],
  delivered:['Delivered', 'Delivered'],
  refunded:['Refunded', 'Refunded'],
}

describe('J2: supplier stock, signed-in buyer, simulated payment, USD', { concurrency:false }, () => {
  let h, order, shipment
  before(async () => { h = await harness() })
  after(async () => { await h?.close() })

  test('a completed, uncaptured order waits for payment and sends nothing', async () => {
    order = await h.openOrder(await h.buyerHeaders())
    assert.equal(order.session.currency, 'usd')
    const { buyer } = await h.bothSay(order, 'awaiting_payment', wording.awaiting_payment)
    assert.equal(buyer.currency_code, 'usd')
    assert.deepEqual(await h.counts(order.orderId), { requests:0, fulfillments:0, receipts:0 })
  })

  test('a signed capture dispatches once and both sides say it is with the supplier', async () => {
    await h.send(order, 'captured')
    await h.captured(order)
    await h.settled(order.orderId, 'accepted')
    await h.bothSay(order, 'preparing', wording.preparing)
    assert.deepEqual(await h.counts(order.orderId), { requests:1, fulfillments:1, receipts:1 })
  })

  test('the operator ships, then delivers, and both sides follow', async () => {
    shipment = await h.ship(order)
    await h.bothSay(order, 'shipped', wording.shipped)
    await shipment.delivered()
    await h.bothSay(order, 'delivered', wording.delivered)
    assert.deepEqual(await h.counts(order.orderId), { requests:1, fulfillments:1, receipts:1 })
  })

  test('a full refund reads Refunded with the original total', async () => {
    const before = (await h.buyerView(order)).total
    await h.refund(order)
    const { buyer } = await h.bothSay(order, 'refunded', wording.refunded)
    assert.equal(buyer.total, before)
    assert.notEqual(Number(buyer.total), 0)
  })

  describe('order access', () => {
    const unavailable = answer => {
      assert.equal(answer.status, 404, answer.text.slice(0, 200))
      assert.deepEqual(answer.data, { error:{ code:'ORDER_UNAVAILABLE' } })
      assert.match(answer.cache, /private/)
      assert.match(answer.cache, /no-store/)
    }

    test('another buyer, no buyer and a draft id all read Order unavailable', async () => {
      const other = await h.buyerHeaders(h.facts.otherBuyer)
      unavailable(await h.call(`/store/orders/${order.orderId}`, undefined, other))
      unavailable(await h.call(`/store/orders/${order.orderId}`, undefined,
        { 'x-publishable-api-key':h.facts.publishableKey }))
      const draft = await h.ok('/admin/draft-orders', { region_id:h.facts.regionId, email:'c6-draft@example.test',
        sales_channel_id:h.facts.channelId }, h.admin)
      unavailable(await h.call(`/store/orders/${draft.draft_order.id}`, undefined, order.headers))
    })

    test("the owner's list carries the same state as the single read", async () => {
      const [single, list] = [await h.buyerView(order), await h.ok('/store/orders', undefined, order.headers)]
      assert.ok(single.state?.key, 'the single read has a state')
      assert.deepEqual(list.orders.find(item => item.id === order.orderId)?.state, single.state)
    })

    test('list filters naming another buyer show nothing of theirs', async () => {
      const other = await h.buyerHeaders(h.facts.otherBuyer)
      const [{ customer_id:customer }] = await h.rows('select customer_id from "order" where id = $1', [order.orderId])
      for (const query of [`id=${order.orderId}`, `customer_id=${customer}`, `sales_channel_id=${h.facts.channelId}`]) {
        const answer = await h.call('/store/orders?' + query, undefined, other)
        assert.ok([200, 400].includes(answer.status), `${query}: ${answer.status}`)
        assert.ok(!answer.text.includes(order.orderId), `${query} showed the order`)
      }
    })

    test('responses carry no name, address, payment id or supplier reference', async () => {
      const [request] = await h.requests(order.orderId)
      const payment = await h.paymentOf(order)
      for (const view of [await h.buyerView(order), await h.merchantView(order)]) {
        const text = JSON.stringify(view)
        for (const secret of ['Proof', 'Shopper', 'Fictional Street', 'c6-proof@', payment.id, request.receipt_reference]) {
          assert.ok(!text.includes(secret), `a view shows ${secret.slice(0, 12)}`)
        }
      }
    })

    test('an operator without the grant gets the same denial as the request routes', async () => {
      const stranger = await h.adminToken('other')
      const reference = await h.call('/admin/supplier/requests/' + order.orderId, undefined, stranger)
      const orders = await h.call('/admin/supplier/orders', undefined, stranger)
      assert.equal(reference.status, 403)
      assert.equal(orders.status, reference.status)
      assert.ok(!orders.text.includes(order.orderId))
      const anonymous = await h.call('/admin/supplier/orders')
      assert.equal(anonymous.status, 401)
    })
  })
})
