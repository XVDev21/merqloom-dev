// C6-T faults F-a (supplier stock) to F-e and the remaining D1 states (docs/handoffs/C6-JOURNEYS.md). Runs only inside the worker
// that scripts/c6-runner.mjs starts, one C6_GROUP per freshly booted profile B. The late and fail groups boot with their D4 setting.
// Holds are database triggers on this disposable database; recovery happens without any edit.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { after, before, describe, test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { harness } from './c6-fixtures.mjs'

const group = process.env.C6_GROUP
const only = name => ({ skip:group === name ? false : `runs in the C6 runner's ${name} group`, concurrency:false })
const one = { requests:1, fulfillments:1, receipts:1 }

describe('C6 faults', { concurrency:false }, () => {
  let h
  before(async () => { if (group) h = await harness() })
  after(async () => { await h?.close() })

  // The restarted backend must share no pipe with this process, or the test run never ends and writes no summary.
  const restartBackend = () => execFileSync('bash', ['/tmp/c6.sh', 'restart'], { stdio:'ignore', timeout:300_000 })

  const dispatched = async () => {
    const order = await h.openOrder(await h.buyerHeaders())
    await h.send(order, 'captured')
    await h.captured(order)
    return order
  }

  describe('duplicate and states', only('states'), () => {
    test('F-b: a replay and concurrent delivery of one capture leave one of everything', async () => {
      const order = await h.openOrder(await h.buyerHeaders())
      const event = h.signed(order, 'captured')
      await Promise.all([h.deliver(event), h.deliver(event)])
      await h.captured(order)
      await h.settled(order.orderId, 'accepted')
      // The ledger lets a repeat act again only after its 30 s settle window; the webhook itself runs 5 s late.
      await delay(31000)
      await h.deliver(event)
      await delay(8000)
      await h.bothSay(order, 'preparing', ['Preparing with supplier', 'With supplier'])
      assert.deepEqual(await h.native(order), { payments:1, captures:1 })
      assert.deepEqual(await h.counts(order.orderId), one)
    })

    // Dispatch makes one fulfilment for the whole supplier line, and Medusa ships a fulfilment whole: the quantities in a
    // shipment request are not read. So a supplier order cannot be partly shipped, and both sides must say so.
    test('a supplier line ships whole even when one unit of two is asked for', async () => {
      const order = await h.openOrder(await h.buyerHeaders(), 2)
      await h.send(order, 'captured')
      await h.captured(order)
      await h.settled(order.orderId, 'accepted')
      await h.ship(order, 1)
      await h.bothSay(order, 'shipped', ['On its way', 'Shipped'])
      const [item] = await h.rows(`select shipped_quantity::int as shipped, quantity::int as quantity from order_item
        where order_id = $1 and deleted_at is null order by version desc limit 1`, [order.orderId])
      assert.deepEqual(item, { shipped:2, quantity:2 })
    })

    // Partial shipment needs two fulfilments, so it is checked on a paid direct order made from a draft. The order has
    // no buyer account, so only the merchant view is read.
    test('two one-unit fulfilments read Partly shipped, then Shipped', async () => {
      const [{ id:variant }] = await h.rows(`select v.id from product_variant v join product p on p.id = v.product_id
        where p.handle = 'desk-tray' and v.deleted_at is null limit 1`)
      const [{ id:option }] = await h.rows('select id from shipping_option where deleted_at is null order by id limit 1')
      const [{ id:location }] = await h.rows("select id from stock_location where name = 'Demo warehouse' and deleted_at is null")
      // The granted channel sells supplier stock only; a draft needs the direct warehouse in it too.
      await h.ok(`/admin/stock-locations/${location}/sales-channels`, { add:[h.facts.channelId] }, h.admin)
      const { draft_order:draft } = await h.ok('/admin/draft-orders', { region_id:h.facts.regionId, sales_channel_id:h.facts.channelId,
        email:'c6-direct@example.test', items:[{ variant_id:variant, quantity:2, unit_price:5 }],
        shipping_methods:[{ name:'Synthetic shipping', shipping_option_id:option, amount:0 }] }, h.admin)
      const { order } = await h.ok(`/admin/draft-orders/${draft.id}/convert-to-order`, {}, h.admin)
      // The order keeps its own fulfilments; supplier checkout needs the channel to hold supplier stock only again.
      await h.ok(`/admin/stock-locations/${location}/sales-channels`, { remove:[h.facts.channelId] }, h.admin)
      const { order:detail } = await h.ok(`/admin/orders/${order.id}?fields=id,total,items.id`, undefined, h.admin)
      const { payment_collection:collection } = await h.ok('/admin/payment-collections',
        { order_id:order.id, amount:Number(detail.total) }, h.admin)
      await h.ok(`/admin/payment-collections/${collection.id}/mark-as-paid`, { order_id:order.id }, h.admin)
      const path = `/admin/orders/${order.id}`
      const items = [{ id:detail.items[0].id, quantity:1 }]
      for (const [state, label] of [['partly_shipped', 'Partly shipped'], ['shipped', 'Shipped']]) {
        await h.ok(path + '/fulfillments', { items, location_id:location, no_notification:true }, h.admin)
        const [{ id:fulfillment }] = await h.rows(`select f.id from order_fulfillment l join fulfillment f on f.id = l.fulfillment_id
          where l.order_id = $1 and f.shipped_at is null and f.deleted_at is null`, [order.id])
        await h.ok(`${path}/fulfillments/${fulfillment}/shipments`, { items, labels:[], no_notification:true }, h.admin)
        const merchant = await h.merchantView({ orderId:order.id })
        assert.deepEqual([merchant?.state, merchant?.label], [state, label])
      }
    })

    // The synthetic ownership fence of the C5b-0 sequences holds dispatch, so a paid order has no request row.
    test('a paid order that could not be sent yet reads Paid; not yet sent', async () => {
      const order = await h.openOrder(await h.buyerHeaders())
      const fence = randomUUID()
      await h.db.query("insert into supplier_proof_operation (id, supplier_id, kind, target) values ($1, $2, 'dispatch', $3)",
        [fence, h.facts.supplierId, fence])
      try {
        await h.send(order, 'captured')
        await h.captured(order)
        await h.bothSay(order, 'paid_sending', ['Preparing with supplier', 'Paid; not yet sent'])
        assert.deepEqual(await h.requests(order.orderId), [])
      } finally {
        await delay(5000) // the capture subscriber runs after the webhook has answered
        await h.db.query('delete from supplier_proof_operation where id = $1', [fence])
      }
    })

    // Native cancellation refunds a captured payment itself, and is refused while a fulfilment exists, so dispatch is held.
    // Whatever cancellation leaves, the two views must match the native amounts.
    test('a cancelled, captured order matches the captured and refunded amounts', async () => {
      const order = await h.openOrder(await h.buyerHeaders())
      const fence = randomUUID()
      await h.db.query("insert into supplier_proof_operation (id, supplier_id, kind, target) values ($1, $2, 'dispatch', $3)",
        [fence, h.facts.supplierId, fence])
      try {
        await h.send(order, 'captured')
        await h.captured(order)
        await h.ok(`/admin/orders/${order.orderId}/cancel`, {}, h.admin)
      } finally {
        await delay(5000)
        await h.db.query('delete from supplier_proof_operation where id = $1', [fence])
      }
      const [money] = await h.rows(`select
        coalesce((select sum(c.amount) from capture c join payment p on p.id = c.payment_id
          where p.payment_session_id = $1 and c.deleted_at is null), 0)::float as captured,
        coalesce((select sum(r.amount) from refund r join payment p on p.id = r.payment_id
          where p.payment_session_id = $1 and r.deleted_at is null), 0)::float as refunded`, [order.session.id])
      const view = await h.buyerView(order)
      console.log(`cancelled and captured: ${JSON.stringify({ ...money, state:view.state })}`)
      if (money.refunded >= money.captured) assert.equal(view.state.key, 'refunded')
      else {
        assert.equal(view.state.key, 'cancelled')
        assert.equal(view.state.refund_pending, true)
        assert.equal(view.state.label, 'Cancelled (refund pending)')
      }
      assert.equal((await h.merchantView(order)).state, view.state.key)
    })

    test('a partial refund reads Partly refunded and money before anything else', async () => {
      const order = await dispatched()
      await h.settled(order.orderId, 'accepted')
      await h.refund(order, 0.5)
      const view = await h.buyerView(order)
      assert.equal(view.state.key, 'partly_refunded')
      assert.match(view.state.label, /^Partly refunded: .+ of .+ returned$/)
      assert.equal((await h.merchantView(order)).label, 'Partly refunded')
    })

    test('the merchant list shows the newest order first', async () => {
      const older = await h.openOrder(await h.buyerHeaders())
      const newer = await h.openOrder(await h.buyerHeaders())
      const { orders } = await h.ok('/admin/supplier/orders?limit=50', undefined, h.admin)
      assert.deepEqual(orders.slice(0, 2).map(item => item.order_id), [newer.orderId, older.orderId])
    })

    test('a cancelled, uncaptured order reads Cancelled and sends nothing', async () => {
      const order = await h.openOrder(await h.buyerHeaders())
      await h.ok(`/admin/orders/${order.orderId}/cancel`, {}, h.admin)
      await h.bothSay(order, 'cancelled', ['Cancelled', 'Cancelled'])
      assert.deepEqual(await h.counts(order.orderId), { requests:0, fulfillments:0, receipts:0 })
    })

    // The C4-0 event leaves the native payment uncanceled; the simulator's own derived status is what says it failed.
    test('a signed failed event reads as a payment failure on both sides and sends nothing', async () => {
      const order = await h.openOrder(await h.buyerHeaders())
      await h.send(order, 'failed')
      const { buyer, merchant } = await h.bothSay(order, 'payment_failed', ['Payment didn\'t go through', 'Payment failed'])
      assert.deepEqual([buyer.state.next, merchant.next], ['Contact the store', 'Contact the buyer'])
      // Evidence: the session, and whether a native payment exists and was canceled.
      console.log(`mq-sim failed, native rows: ${JSON.stringify(await h.rows(`select s.status as session, p.id is not null as payment,
        p.canceled_at from payment_session s left join payment p on p.payment_session_id = s.id and p.deleted_at is null
        where s.id = $1`, [order.session.id]))}`)
      assert.deepEqual(await h.counts(order.orderId), { requests:0, fulfillments:0, receipts:0 })
    })
  })

  describe('lost supplier stock', only('stock'), () => {
    test('F-a: zero supplier stock before completion leaves no order, payment, reservation or request', async () => {
      const cart = await h.openCart(await h.buyerHeaders())
      const imported = await h.call('/admin/supplier/imports', { supplierId:h.facts.supplierId,
        idempotencyKey:'c6-zero-' + randomBytes(6).toString('hex'),
        csv:`external_sku,variant_sku,quantity,observed_at\nPOUCH-NATURAL,MQ-SUPPLIER-POUCH,0,${new Date().toISOString()}\n` }, h.admin)
      assert.ok([200, 201].includes(imported.status), `import answered ${imported.status} ${imported.text.slice(0, 200)}`)
      assert.equal(imported.data.run.status, 'succeeded')

      const answer = await h.tryComplete(cart)
      assert.notEqual(answer.status, 200, 'completion was accepted with no stock')
      const [counted] = await h.rows(`select
        (select count(*)::int from order_cart where cart_id = $1 and deleted_at is null) as orders,
        (select count(*)::int from payment where payment_session_id = $2 and deleted_at is null) as payments,
        (select count(*)::int from reservation_item where deleted_at is null) as reservations,
        (select count(*)::int from supplier_proof_dispatch) as requests`, [cart.cartId, cart.session.id])
      assert.deepEqual(counted, { orders:0, payments:0, reservations:0, requests:0 })
      const overview = await h.ok('/admin/supplier/overview', undefined, h.admin)
      assert.equal(overview.sources[0].freshness.eligible, false)
    })
  })

  describe('worker restart', only('restart'), () => {
    test('F-c: SIGKILL while acceptance is held converges to one of everything with the same request key', async () => {
      const marker = 6060000 + Math.floor(Math.random() * 100000)
      await h.db.query(`create function c6_hold() returns trigger language plpgsql as $$
        begin perform pg_advisory_xact_lock(${marker}); return new; end $$`)
      await h.db.query(`create trigger c6_hold before update on supplier_proof_dispatch for each row
        when (old.status = 'pending' and new.status = 'accepted') execute function c6_hold()`)
      await h.db.query('select pg_advisory_lock($1)', [marker])
      let order, key
      try {
        order = await dispatched()
        await h.until('the worker at the held acceptance', async () => (await h.rows(
          "select 1 from pg_locks where locktype = 'advisory' and objid = $1 and not granted", [marker])).length > 0)
        const [held] = await h.requests(order.orderId)
        key = held.request_key
        await h.bothSay(order, 'retrying', ['Preparing with supplier', 'Retrying'])
        process.kill(-Number(readFileSync('/tmp/backend.pid', 'utf8')), 'SIGKILL')
      } finally {
        await h.db.query('select pg_advisory_unlock($1)', [marker])
        await h.db.query('drop trigger c6_hold on supplier_proof_dispatch')
        await h.db.query('drop function c6_hold()')
      }
      restartBackend()
      // The 45 s lease has to lapse and the one-minute job has to run; nothing is edited.
      const request = await h.settled(order.orderId, 'accepted', 240000)
      assert.equal(request.request_key, key)
      await h.bothSay(order, 'preparing', ['Preparing with supplier', 'With supplier'])
      assert.equal((await h.requests(order.orderId)).length, 1)
      assert.deepEqual(await h.counts(order.orderId), one)
    })
  })

  describe('late tracking', only('late'), () => {
    test('F-d: no shipment by the expected date reads late on both sides until it ships', async () => {
      const order = await dispatched()
      await h.settled(order.orderId, 'accepted')
      const view = await h.until('the late state', () => h.buyerView(order), seen => seen.state?.key === 'late', 90000)
      assert.ok(view.state.expected_by, 'a simulated expected-by date is shown')
      assert.equal(view.state.label,
        `Taking longer than expected; expected by ${view.state.expected_by.slice(0, 10)} (simulated)`)
      const merchant = await h.merchantView(order)
      assert.equal(merchant.state, 'late')
      assert.match(merchant.label, /^Late: no shipment by /)
      const counted = await h.counts(order.orderId)
      await h.ship(order)
      await h.bothSay(order, 'shipped', ['On its way', 'Shipped'])
      assert.deepEqual(await h.counts(order.orderId), counted)
    })
  })

  describe('late sending', only('late'), () => {
    test('a paid order still unsent past the threshold reads as a supplier problem', async () => {
      const order = await h.openOrder(await h.buyerHeaders())
      const fence = randomUUID()
      await h.db.query("insert into supplier_proof_operation (id, supplier_id, kind, target) values ($1, $2, 'dispatch', $3)",
        [fence, h.facts.supplierId, fence])
      try {
        await h.send(order, 'captured')
        await h.captured(order)
        await h.bothSay(order, 'supplier_problem', ['We\'re checking your order', 'Problem: submission failed; contact your operator'])
        assert.deepEqual(await h.requests(order.orderId), [])
      } finally {
        await delay(5000)
        await h.db.query('delete from supplier_proof_operation where id = $1', [fence])
      }
    })
  })

  // This group boots with both D4 settings and the C6 flag off.
  describe('C6 settings without the C6 flag', only('off'), () => {
    test('neither the fault knob nor the late threshold does anything', async () => {
      const order = await dispatched()
      await h.settled(order.orderId, 'accepted')
      await delay(35000)
      const { buyer } = await h.bothSay(order, 'preparing', ['Preparing with supplier', 'With supplier'])
      assert.equal(buyer.state.expected_by, null)
      assert.deepEqual(await h.counts(order.orderId), one)
    })
  })

  describe('supplier never answers', only('fail'), () => {
    test('F-e across SIGKILL: the knob counts the stored attempts, not the process', async () => {
      const order = await dispatched()
      const started = await h.until('a first failed attempt', async () => (await h.requests(order.orderId))[0],
        seen => seen?.attempts >= 1)
      assert.ok(started.attempts < 3, 'restarted before the attempts ran out')
      process.kill(-Number(readFileSync('/tmp/backend.pid', 'utf8')), 'SIGKILL')
      restartBackend()
      const request = await h.settled(order.orderId, 'failed', 300000)
      assert.equal((await h.attempts(request.request_key)).length, 3)
      assert.deepEqual(await h.counts(order.orderId), { requests:1, fulfillments:1, receipts:0 })
    })

    test('F-e: three failed submits read as a supplier problem with no receipt', async () => {
      const order = await dispatched()
      const request = await h.settled(order.orderId, 'failed', 300000)
      const { merchant } = await h.bothSay(order, 'supplier_problem', ['We\'re checking your order', 'Problem: supplier not answering'])
      assert.equal(merchant.reason, 'supplier not answering')
      const read = await h.ok('/admin/supplier/requests/' + order.orderId, undefined, h.admin)
      assert.equal(read.request.reason, 'supplier not answering')
      assert.equal((await h.attempts(request.request_key)).length, 3)
      assert.deepEqual(await h.counts(order.orderId), { requests:1, fulfillments:1, receipts:0 })
      assert.equal((await h.requests(order.orderId)).length, 1)
    })
  })
})
