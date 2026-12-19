import Link from 'next/link'
import { buyerAuth, buyerRoutes, socialConnections } from './auth0'
import { readSession } from '../session'
import { getSessionCart } from '../buyer-session'
import { isStoreCurrency, money } from '../cart-native'
import { CartThumbnail } from '../product-image'
import view from '../transaction.module.css'
import styles from './account.module.css'
import EntryPanel, { entryView } from './entry-panel'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Buyer account | Merqloom Store', robots:{index:false, follow:false} }

async function readCartSummary() {
    const {session, expired} = await readSession()
    if (expired) return {message:'Your cart session expired. Open the Store to choose your items again.'}
    if (session?.supplierBuyerId || session?.phase === 'complete' || session?.phase === 'completing') {
      return {message:'Open your cart to see its current status.'}
    }
    const cart = session?.cartId ? await getSessionCart(session) : null
    if (!cart?.items.length || cart.completed_at) return {message:'Your cart is empty.'}
    return {cart}
}

async function CartSummary() {
  const result = await readCartSummary().catch(() => null)
  if (!result) return <p role="alert">Your cart could not be loaded. Return to your cart to try again.</p>
  if (!result.cart) return <p>{result.message}</p>
  const {cart} = result
  const currency = cart.currency_code
  if (!isStoreCurrency(currency)) return <p role="alert">Cart amounts are unavailable until the currency is confirmed.</p>
  return <>
      <ul className={view.receiptLines}>{cart.items.map(item => <li key={item.id}>
        <CartThumbnail sku={item.variant_sku}/>
        <span><strong>{item.title}</strong><small>{item.variant_title} · Qty {item.quantity}</small></span>
        <b>{money(item.total, currency)}</b>
      </li>)}</ul>
      <dl className={view.totals}><div><dt>Item subtotal</dt><dd>{money(cart.item_subtotal, currency)}</dd></div></dl>
  </>
}

export default async function AccountPage({searchParams}:{searchParams:Promise<{error?:string}>}) {
  const auth = buyerAuth()
  const session = auth && await auth.getSession()
  const connections = socialConnections()
  const {error} = await searchParams
  if (session) return <EntryPanel view={entryView('ready')} email={session.user.email}>
    <CartSummary/>
    <p>Review only. No order or payment has been submitted.</p>
    <Link className={view.action} href="/store/cart">Edit cart</Link>
    <a className={styles.secondary} href={buyerRoutes.logout}>Sign out</a>
  </EntryPanel>
  return <EntryPanel view={entryView(auth ? 'signed-out' : 'unavailable')}
    notice={auth && error === 'auth' ? 'Sign-in could not be completed. Try again or return to your cart.' : undefined}>
    {auth ? <div className={styles.actions}>
      <a className={view.action} href={buyerRoutes.login}>Sign in</a>
      <a className={styles.secondary} href={buyerRoutes.login+'?mode=signup'}>Create an account</a>
    </div> : <div className={styles.actions}><button disabled>Sign in</button><button disabled>Create an account</button></div>}
    <div className={styles.social}>{(['google','apple'] as const).map(provider => {
      const label = 'Continue with ' + (provider === 'google' ? 'Google' : 'Apple')
      return auth && connections[provider]
        ? <a key={provider} href={buyerRoutes.login+'?provider='+provider}>{label}</a>
        : <button disabled key={provider}>{label} <small>Unavailable</small></button>
    })}</div>
  </EntryPanel>
}
