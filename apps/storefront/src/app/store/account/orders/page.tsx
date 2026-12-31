import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { isStoreCurrency, money } from '../../cart-native'
import styles from '../../store.module.css'
import journey from '../../transaction.module.css'
import TestModeNotice from '../../test-mode-notice'
import { ownershipEnabled, shopperOrders } from '../ownership'
import view from './orders.module.css'
import { groupOf, orderGroups } from './groups'
import { shopperSignIn, signedInShopper } from './shopper'

export const dynamic = 'force-dynamic'
export const metadata = {title:'Order history | Merqloom Store', robots:{index:false, follow:false}}

const path = '/store/account/orders'
const pageSize = 10
const lastPage = 100
// A group is read across the most recent pages, ten orders each.
const groupPages = 10
const pageHref = (page:number) => page > 1 ? `${path}?page=${page}` : path
const day = new Intl.DateTimeFormat('en-GB', {day:'numeric', month:'long', year:'numeric', timeZone:'Asia/Manila'})

type Row = {id:string; display_id:number; currency_code:string; total:string; created_at:string; state:{key:string; label:string}}
type Listed = {orders:Row[]; count:number}

const listed = (body:unknown):body is Listed => {
  const value = body as Partial<Listed> | null
  return Array.isArray(value?.orders) && Number.isInteger(value.count) && value.orders.every(order =>
    /^order_[A-Za-z0-9]{1,100}$/.test(order.id) && isStoreCurrency(order.currency_code) && Number.isFinite(Number(order.total)) &&
    !Number.isNaN(Date.parse(order.created_at)) && typeof order.state?.label === 'string')
}

function Message({title, children}:{title:string; children:React.ReactNode}) {
  return <section className={styles.message}><h1>{title}</h1>{children}<p><Link href="/store">Back to store</Link></p></section>
}

export default async function OrderHistory({searchParams}:{searchParams:Promise<{page?:string | string[]; group?:string | string[]}>}) {
  if (!ownershipEnabled()) notFound()
  const {page:asked, group:named} = await searchParams
  const group = orderGroups.find(found => found.id === named)
  const number = typeof asked === 'string' && /^[1-9]\d{0,2}$/.test(asked) ? Number(asked) : 1
  const page = group || number > lastPage ? 1 : number
  const here = group ? `${path}?group=${group.id}` : pageHref(page)
  const signIn = shopperSignIn(pageHref(page))
  const shopper = await signedInShopper()
  if (!shopper) redirect(signIn)
  let answer = await shopperOrders(shopper, {purpose:'orders', offset:(page - 1) * pageSize})
  // The service pages by date only, so a group reads on until the history or the limit ends. One failed page fails the whole view.
  let capped = false
  if (group && answer.status === 'ok' && listed(answer.body)) {
    const {count} = answer.body
    const rows = [...answer.body.orders]
    for (let read = 1; read * pageSize < count && answer.status === 'ok'; read++) {
      if (read === groupPages) { capped = true; break }
      answer = await shopperOrders(shopper, {purpose:'orders', offset:read * pageSize})
      if (answer.status === 'ok' && listed(answer.body)) rows.push(...answer.body.orders)
      else if (answer.status === 'ok') answer = {status:'unavailable'}
    }
    if (answer.status === 'ok') answer = {...answer, body:{orders:rows, count}}
  }
  if (answer.status === 'signed-out') redirect(signIn)
  if (answer.status === 'denied') return <Message title="Order history">
    <p>Orders are not available for this account.</p>
  </Message>
  if (answer.status !== 'ok' || !listed(answer.body)) return <Message title="Order history temporarily unavailable">
    <p><a href={here}>Retry</a></p>
  </Message>
  const {count} = answer.body
  const orders = group ? answer.body.orders.filter(order => groupOf(order.state.key) === group) : answer.body.orders
  const older = !group && page < lastPage && page * pageSize < count

  return <section className={`${journey.journey} ${view.history}`}>
    <h1>Order history</h1>
    <nav className={view.pages} aria-label="Order groups">
      {[{id:'', label:'All'}, ...orderGroups].map(({id, label}) =>
        <Link key={id} href={id ? `${path}?group=${id}` : path} prefetch={false} aria-current={id === (group?.id ?? '') ? 'page' : undefined}>{label}</Link>)}
    </nav>
    {capped && <p>Only your {groupPages * pageSize} most recent orders are shown in groups.</p>}
    {orders.length === 0 ? <p>{group ? 'No orders in this group.' : page > 1 ? 'There are no older orders.' : 'You have no orders yet.'}</p> : <>
      <ul className={view.list}>
        {orders.map(order => <li key={order.id}>
          <Link href={`${path}/${order.id}`} prefetch={false}>
            <span className={view.number}>Order #{order.display_id}</span>
            <span>{day.format(new Date(order.created_at))}</span>
            <span>{groupOf(order.state.key)?.label ?? order.state.label}</span>
            <span className={view.total}>{money(Number(order.total), order.currency_code as 'php' | 'usd')}</span>
          </Link>
        </li>)}
      </ul>
      <TestModeNotice />
    </>}
    {(page > 1 || older) && <nav className={view.pages} aria-label="Order history pages">
      {page > 1 && <Link href={pageHref(page - 1)} prefetch={false}>Newer orders</Link>}
      {older && <Link href={pageHref(page + 1)} prefetch={false}>Older orders</Link>}
    </nav>}
    <Link className={journey.returnLink} href="/store">Back to store</Link>
  </section>
}
