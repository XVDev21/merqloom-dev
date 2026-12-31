import Link from 'next/link'
import { money } from '../../../cart-native'
import view from '../../../transaction.module.css'
import type { OrderDetail } from '../detail-types'
import styles from './order-detail.module.css'

const day = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'long', year:'numeric', timeZone:'Asia/Manila'})
const when = (value:string | null) => value && !Number.isNaN(Date.parse(value)) ? day.format(new Date(value)) : null

type Status = { display_id:number; total:string | number; currency_code:string; state:{ key:string; label:string; next:string } }

// A cancelled or refunded order has nothing left to track, so none is promised.
const closed = ['cancelled', 'refunded', 'partly_refunded']

// Presentation only: everything shown is in the order given. No step, date or courier is inferred. readDetail has already
// dropped a tracking link that is not a web address.
export default function OrderDetailView({order, detail, href}:{order:Status; detail:OrderDetail; href:string}) {
  const price = (amount:number) => money(Number(amount), order.currency_code as Parameters<typeof money>[1])
  const dates = [['Ordered', when(detail.created_at)], ['Shipped', when(detail.shipped_at)], ['Delivered', when(detail.delivered_at)]]
    .filter((entry):entry is [string, string] => Boolean(entry[1]))
  const address = detail.shipping_address
  const lines = address ? [[address.first_name, address.last_name].filter(Boolean).join(' '), address.address_1, address.address_2,
    [[address.city, address.province].filter(Boolean).join(', '), address.postal_code].filter(Boolean).join(' '), address.phone].filter(Boolean) : []
  return <section className={view.journey}>
    <Link className={view.returnLink} href="/store/account/orders" prefetch={false}>Back to order history</Link>
    <h1>Order status</h1>
    <div className={`${view.paper} ${styles.state}`} data-order-state={order.state.key}>
      <h2>{order.state.label}</h2>
      {order.state.next && <p>Next: {order.state.next}</p>}
      <p>Order #{order.display_id}</p>
      <a href={href}>Refresh status</a>
    </div>
    <div className={view.columns}>
      <div className={styles.main}>
        <h2>Items</h2>
        <ul className={view.cartLines}>{detail.items.map(item => <li key={item.id}>
          <div className={view.lineBody}><div className={view.lineHeading}>
            <div><h3>{item.title}</h3>{item.variant_title && <p>{item.variant_title}</p>}<p>{item.quantity} × {price(item.unit_price)}</p></div>
            <strong>{price(item.total)}</strong>
          </div></div>
        </li>)}</ul>
        <h2>Delivery and tracking</h2>
        <dl className={styles.dates}>{dates.map(([label, date]) => <div key={label}><dt>{label}</dt><dd>{date}</dd></div>)}</dl>
        {detail.tracking.length ? <ul className={styles.tracking}>{detail.tracking.map(entry => <li key={entry.number}>
          Tracking number: {entry.url ? <a href={entry.url} rel="noreferrer">{entry.number}</a> : entry.number}
        </li>)}</ul> : !closed.includes(order.state.key) && <p>No tracking yet</p>}
        {address && <><h2>Delivery address</h2>
        <address className={styles.address}>{lines.map((line, index) => <span key={index}>{line}<br/></span>)}</address></>}
      </div>
      <aside className={view.paper}>
        <h2>Order summary</h2>
        <dl className={view.totals}>
          <div><dt>Item subtotal</dt><dd>{price(detail.item_subtotal)}</dd></div>
          <div><dt>Shipping</dt><dd>{price(detail.shipping_total)}</dd></div>
          <div><dt>Total</dt><dd>{price(Number(order.total))}</dd></div>
        </dl>
      </aside>
    </div>
  </section>
}
