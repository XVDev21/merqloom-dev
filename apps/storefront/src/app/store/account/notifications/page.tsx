// B4: order updates. It is the shopper's own order list, newest first; no event, message or read state is stored or invented.
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import styles from '../../store.module.css'
import journey from '../../transaction.module.css'
import TestModeNotice from '../../test-mode-notice'
import view from '../orders/orders.module.css'
import { shopperSignIn, signedInShopper } from '../orders/shopper'
import { ownershipEnabled, shopperOrders } from '../ownership'
import local from './notifications.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Order updates | Merqloom Store', robots:{ index:false, follow:false } }

const path = '/store/account/notifications'
const day = new Intl.DateTimeFormat('en-GB', { day:'numeric', month:'long', year:'numeric', timeZone:'Asia/Manila' })

type Row = { id:string; display_id:number; created_at:string; state:{ label:string } }

const listed = (body:unknown): body is { orders:Row[] } => {
  const orders = (body as { orders?:Row[] } | null)?.orders
  return Array.isArray(orders) && orders.every(order => /^order_[A-Za-z0-9]{1,100}$/.test(order.id) &&
    !Number.isNaN(Date.parse(order.created_at)) && typeof order.state?.label === 'string')
}

function Message({ title, children }: { title:string; children:React.ReactNode }) {
  return <section className={`${styles.message} ${styles.cartRecovery} ${local.message}`}><h1>{title}</h1>{children}<p><Link href="/store">Back to store</Link></p></section>
}

export default async function OrderUpdates() {
  if (!ownershipEnabled()) notFound()
  const shopper = await signedInShopper()
  if (!shopper) redirect(shopperSignIn(path))
  const answer = await shopperOrders(shopper, { purpose:'orders', offset:0 })
  if (answer.status === 'signed-out') redirect(shopperSignIn(path))
  if (answer.status === 'denied') return <Message title="Order updates"><p>Orders are not available for this account.</p></Message>
  if (answer.status !== 'ok' || !listed(answer.body)) return <Message title="Order history temporarily unavailable">{/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full GET, so the orders are read again */}
    <p><a href={path}>Retry</a></p></Message>
  const orders = [...answer.body.orders].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))

  return <section className={`${journey.journey} ${local.updates}`}>
    <h1 className={local.title}>Order updates</h1>
    {orders.length === 0 ? <p>No order updates yet.</p> : <>
      <ul className={view.list}>
        {orders.map(order => <li key={order.id}>
          <Link href={`/store/account/orders/${order.id}`} prefetch={false}>
            <span className={view.number}>{order.state.label}</span>
            <span>Order #{order.display_id}</span>
            <span>Ordered {day.format(new Date(order.created_at))}</span>
          </Link>
        </li>)}
      </ul>
      <TestModeNotice />
    </>}
    <Link className={journey.returnLink} href="/store">Back to store</Link>
  </section>
}
