/* eslint-disable @next/next/no-html-link-for-pages -- Retry must issue a fresh document request. */
import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import OrderTotals from '../order-totals'
import ReceiptLines from '../receipt-lines'
import view from '../transaction.module.css'
import PendingButton from '../pending-button'
import { browserSessionActive, readSession } from '../session'
import { buyerForCart, signInPath } from '../buyer-session'
import { isStoreCurrency, StoreFailure } from '../cart-native'
import styles from '../store.module.css'
import TestModeNotice from '../test-mode-notice'
import { isSimulationCheckout } from '../checkout-mode'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Order confirmation | Merqloom Store', robots: { index: false, follow: false } }
export default async function Confirmation() {
  let current: Awaited<ReturnType<typeof readSession>>
  try { current = await readSession() } catch { return <div className={styles.message}><h1>Confirmation temporarily unavailable</h1><p>Please try again.</p><a href="/store/confirmation">Retry confirmation</a></div> }
  const order = current.session?.phase === 'complete' ? current.session.order : undefined
  if (!order) return <div className={styles.message}><h1>No confirmed order in this session</h1><p>If an order is still processing, return to checkout to check its status.</p><Link href="/store/checkout">Go to checkout</Link></div>
  try { if (current.session) await buyerForCart(current.session) } catch (error) {
    if (error instanceof StoreFailure && error.status === 401) return <div className={styles.message}><h1>Sign in to view your receipt</h1><p>Use the same account you placed the order with.</p><Link href={signInPath('/store/confirmation')}>Sign in</Link></div>
    return <div className={styles.message}><h1>Confirmation temporarily unavailable</h1><a href="/store/confirmation">Retry confirmation</a></div>
  }
  if (current.session?.account && current.token && !await browserSessionActive(current.token)) {
    return <div className={styles.message}><h1>No confirmed order in this session</h1><Link href="/store/cart">Go to cart</Link></div>
  }
  const currency = order.currency === undefined && process.env.MERQLOOM_LEGACY_PHP_RECEIPTS === 'verified-demo' &&
    process.env.MERQLOOM_BOOTSTRAP_PROFILE === undefined ? 'php' : order.currency
  if (!isStoreCurrency(currency)) return <div className={styles.message}><h1>Receipt currency needs confirmation</h1><p>Keep this session and contact the merchant to confirm the original amount.</p></div>
  return <section className={view.journey}>
    <div className={view.receiptLayout}>
      <div className={view.confirmed}>
        <h1>{isSimulationCheckout() ? 'Test order confirmed' : 'Order confirmed'}</h1>
        <p>Order #{order.displayId} is confirmed.</p>
        <TestModeNotice />
        {order.orderId && <Link className={view.statusLink} href={`/store/account/orders/${order.orderId}`} prefetch={false}>View order status</Link>}
      </div>
      <div className={view.paper}>
        <h2>Receipt #{order.displayId}</h2>
        <ReceiptLines currency={currency} items={order.items} />
        <OrderTotals currency={currency} items={order.itemSubtotal} shippingLabel="Shipping" shipping={order.shippingTotal} tax={order.taxTotal} total={order.total} />
        <form action="/store/cart/action" method="post"><input type="hidden" name="action" value="reset" /><PendingButton icon={<ActionIcon name="add-to-cart"/>}>Start a new cart</PendingButton></form>
      </div>
    </div>
  </section>
}
