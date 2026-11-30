/* eslint-disable @next/next/no-html-link-for-pages -- Retry must issue a fresh document request. */
import Link from 'next/link'
import OrderTotals from '../order-totals'
import ReceiptLines from '../receipt-lines'
import view from '../transaction.module.css'
import PendingButton from '../pending-button'
import { readSession } from '../session'
import styles from '../store.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Order confirmation | Merqloom Store' }
export default async function Confirmation() {
  let current: Awaited<ReturnType<typeof readSession>>
  try { current = await readSession() } catch { return <div className={styles.message}><h1>Confirmation temporarily unavailable</h1><p>Please try again.</p><a href="/store/confirmation">Retry confirmation</a></div> }
  const order = current.session?.phase === 'complete' ? current.session.order : undefined
  if (!order) return <div className={styles.message}><h1>No confirmed order in this session</h1><p>If an order is still processing, return to checkout to check its status.</p><Link href="/store/checkout">Go to checkout</Link></div>
  return <section className={view.journey}>
    <div className={view.receiptLayout}>
      <div className={view.confirmed}>
        <h1>Test order confirmed</h1>
        <p>Order #{order.displayId} is confirmed. Payment and shipping are simulated: no charge or delivery will take place.</p>
      </div>
      <div className={view.paper}>
        <h2>Receipt #{order.displayId}</h2>
        <ReceiptLines items={order.items} />
        <OrderTotals items={order.itemSubtotal} shippingLabel="Simulated shipping" shipping={order.shippingTotal} tax={order.taxTotal} total={order.total} />
        <form action="/store/cart/action" method="post"><input type="hidden" name="action" value="reset" /><PendingButton>Start a new cart</PendingButton></form>
      </div>
    </div>
  </section>
}
