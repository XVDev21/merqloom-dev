import Link from 'next/link'
import { notFound } from 'next/navigation'
import { readBuyer, signInPath } from '../../../buyer-session'
import { money, native, StoreFailure } from '../../../cart-native'
import styles from '../../../store.module.css'
import { supplierProofKey } from '../../../supplier-config'
import view from '../../../transaction.module.css'

export const dynamic = 'force-dynamic'
export const metadata = {title:'Order status | Merqloom Store'}

const labels = {
  placed:'Order received', preparing:'Preparing your order', partially_shipped:'Part of your order has shipped',
  shipped:'Order shipped', partially_delivered:'Part of your order has been delivered', delivered:'Order delivered', canceled:'Order canceled',
}
type Status = {display_id:number; total:string; currency_code:string; status:keyof typeof labels}

export default async function OrderStatus({params}: {params:Promise<{id:string}>}) {
  if (!supplierProofKey()) notFound()
  const {id} = await params
  const valid = /^order_[A-Za-z0-9]{1,100}$/.test(id)
  const href = valid ? `/store/account/orders/${id}` : '/store'
  const unavailable = <section className={styles.message}><h1>Order unavailable</h1>
    <p>Sign in with the account you used to place the order.</p>
    <Link href={signInPath(href)}>Sign in</Link><p><Link href="/store">Back to store</Link></p>
  </section>
  if (!valid) return unavailable
  let order: Status
  try {
    const buyer = await readBuyer()
    if (!buyer) return unavailable
    ;({order} = await native<{order:Status}>(`orders/${id}`, undefined, 'GET', buyer.access))
    if (!order || !Object.hasOwn(labels, order.status) || order.currency_code !== 'php' || !Number.isFinite(Number(order.total))) throw new Error('Order status unavailable')
  } catch (error) {
    if (error instanceof StoreFailure && [401,403,404].includes(error.status)) return unavailable
    return <section className={styles.message}><h1>Order status temporarily unavailable</h1>
      <p>Refresh to check your order again.</p><a href={href}>Retry status</a>
    </section>
  }
  return <section className={view.journey}>
    <Link className={view.returnLink} href="/store">Back to store</Link>
    <h1>Order status</h1>
    <div className={view.paper}>
      <h2>{labels[order.status]}</h2>
      <p>Order #{order.display_id} · {money(Number(order.total))}</p>
      <p>Payment and shipping are simulated.</p>
      <a href={href}>Refresh status</a>
    </div>
  </section>
}
