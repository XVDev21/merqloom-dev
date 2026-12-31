import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { readBuyer, signInPath } from '../../../buyer-session'
import { isStoreCurrency, money, native, StoreFailure } from '../../../cart-native'
import type { StoreCurrency } from '../../../session'
import styles from '../../../store.module.css'
import { supplierProofKey } from '../../../supplier-config'
import TestModeNotice from '../../../test-mode-notice'
import view from '../../../transaction.module.css'
import { ownershipEnabled, shopperOrders } from '../../ownership'
import { shopperSignIn, signedInShopper } from '../shopper'
import { readDetail } from '../detail-types'
import OrderDetailView from './order-detail'

export const dynamic = 'force-dynamic'
export const metadata = {title:'Order status | Merqloom Store', robots:{index:false, follow:false}}

type State = {key:string; label:string; next:string; expected_by:string | null; refunded:string | null; refund_pending:boolean}
type Status = {display_id:number; total:string; currency_code:string; status:string; state:State}

const usable = (found:Status | undefined):found is Status & {currency_code:StoreCurrency} =>
  Boolean(found) && isStoreCurrency(found!.currency_code) && typeof found!.state?.key === 'string' && typeof found!.state.label === 'string' &&
  Number.isFinite(Number(found!.total))

function OrderCard({order, href, back, backLabel}:{order:Status & {currency_code:StoreCurrency}; href:string; back:string; backLabel:string}) {
  return <section className={view.journey}>
    <Link className={view.returnLink} href={back} prefetch={false}>{backLabel}</Link>
    <h1>Order status</h1>
    <div className={view.paper} data-order-state={order.state.key}>
      <h2>{order.state.label}</h2>
      {order.state.next && <p>Next: {order.state.next}</p>}
      <p>Order #{order.display_id} · {money(Number(order.total), order.currency_code)}</p>
      <a href={href}>Refresh status</a>
    </div>
    <TestModeNotice />
  </section>
}

function TemporarilyUnavailable({href}:{href:string}) {
  return <section className={styles.message}><h1>Order status temporarily unavailable</h1>
    <p>Refresh to check your order again.</p><a href={href}>Retry status</a>
  </section>
}

export default async function OrderStatus({params}: {params:Promise<{id:string}>}) {
  const supplier = Boolean(supplierProofKey())
  if (!supplier && !ownershipEnabled()) notFound()
  const {id} = await params
  const valid = /^order_[A-Za-z0-9]{1,100}$/.test(id)
  const href = valid ? `/store/account/orders/${id}` : '/store'
  const unavailable = <section className={styles.message}><h1>Order unavailable</h1>
    <p>Sign in with the account you used to place the order.</p>
    <Link href={supplier ? signInPath(href) : shopperSignIn(href)} prefetch={false}>Sign in</Link><p><Link href="/store">Back to store</Link></p>
  </section>
  if (!valid) return unavailable

  // A signed-in shopper reads with their own binding only. The supplier-proof buyer is never used beside them.
  const shopper = ownershipEnabled() ? await signedInShopper() : null
  if (shopper) {
    const answer = await shopperOrders(shopper, {purpose:'order', order:id})
    if (answer.status === 'ok') {
      const found = (answer.body as {order?:Status}).order
      if (!usable(found)) return <TemporarilyUnavailable href={href} />
      // Without readable items there is no detail to show, only the status card.
      const detail = readDetail(found)
      return detail.items.length ? <><OrderDetailView order={found} detail={detail} href={href} /><TestModeNotice /></>
        : <OrderCard order={found} href={href} back="/store/account/orders" backLabel="Back to order history" />
    }
    if (answer.status === 'unavailable') return <TemporarilyUnavailable href={href} />
    if (answer.status === 'denied') return <section className={styles.message}><h1>Order unavailable</h1>
      <p>This order is not in your account.</p>
      <Link href="/store/account/orders" prefetch={false}>Your order history</Link><p><Link href="/store">Back to store</Link></p>
    </section>
    // Otherwise the sign-in was ended elsewhere, so there is no shopper here.
  }
  if (!supplier) redirect(shopperSignIn(href))

  let order: (Status & {currency_code:StoreCurrency}) | undefined
  try {
    const buyer = await readBuyer()
    if (buyer) {
      const {order:found} = await native<{order:Status}>(`orders/${id}`, undefined, 'GET', buyer.access)
      if (!usable(found)) throw new Error('Order status unavailable')
      order = found
    }
  } catch (error) {
    const refused = error instanceof StoreFailure ? error.status : 0
    if (refused === 403 || refused === 404) return unavailable
    if (refused !== 401) return <TemporarilyUnavailable href={href} />
  }
  // Signed out, or a sign-in the store no longer accepts.
  if (!order) redirect(signInPath(href))
  return <OrderCard order={order} href={href} back="/store" backLabel="Back to store" />
}
