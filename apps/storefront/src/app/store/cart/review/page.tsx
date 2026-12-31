/* eslint-disable @next/next/no-html-link-for-pages -- Retry must issue a fresh document request. */
// CR1: the signed-in shopper's ordinary cart, read-only. The same readers and refusals as the cart page, in the same order,
// and stricter where it matters: a guest, a cart saved to an account, an unconfirmed pointer or a recorded conflict or
// refusal shows no lines here. Viewing writes, resets and consumes nothing. Cart edits happen on the cart page; the one
// form here confirms a changed price (B2), because the account flow ends on this page.
import ActionIcon from '../../../components/action-icon'
import Link from 'next/link'
import { isSimulationCheckout } from '../../checkout-mode'
import { CartThumbnail } from '../../product-image'
import view from '../../transaction.module.css'
import { shopperEmail } from '../../account/identity'
import { isStoreCurrency, money, StoreFailure } from '../../cart-native'
import { buyerForCart, getSessionCart, signInPath } from '../../buyer-session'
import { browserSessionActive, readSession } from '../../session'
import styles from '../../store.module.css'
import { currentPrices, pricesToken, priceChanges } from '../price-change'
import PendingButton from '../../pending-button'
import { getProduct } from '../../catalog'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Review your cart | Merqloom Store', robots: { index: false, follow: false } }

const recovery = `${styles.message} ${styles.cartRecovery}`
const retry = <div className={recovery}><h1>Cart temporarily unavailable</h1><p>Please try again.</p><a href="/store/cart/review">Retry</a></div>
const toCart = <div className={recovery}><h1>Cart unavailable</h1><p>This cart has expired or is no longer available.</p><Link href="/store/cart">Go to your cart</Link></div>
const empty = <div className={recovery}><h1>Your cart is empty</h1><Link className={view.action} href="/store"><ActionIcon name="shop"/>Browse products</Link></div>
const savedToAccount = <div className={recovery}><h1>Saved to your account</h1><p>This cart is saved to your account.</p><Link href="/store/account/saved-cart">Go to your account</Link></div>
const unverifiedCart = <div className={recovery}><h1>Cart temporarily unavailable</h1><p>We couldn’t verify this cart. Go to your account to try again.</p><Link href="/store/account/saved-cart">Go to your account</Link></div>
const issueView = <div className={recovery}><h1>Review your cart</h1><p>There’s an issue with this cart.</p><Link href="/store/account/saved-cart" prefetch={false}>Review cart issue</Link></div>

export default async function CartReviewPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  // Simulation checkout has its own cart and checkout path; review is for the ordinary signed-in cart only.
  if (isSimulationCheckout()) return <div className={recovery}><h1>Review your cart</h1><p>Review your items in your cart.</p><Link href="/store/cart">Go to your cart</Link></div>
  // No guest fallback: without a signed-in shopper nothing about the cart is read or shown.
  if (!await shopperEmail()) return <div className={recovery}><h1>Sign in to review your cart</h1><p>Your cart is still on this device.</p><Link href="/store/cart">Go to your cart</Link></div>
  let current: Awaited<ReturnType<typeof readSession>>
  try { current = await readSession() } catch { return retry }
  const privateCartEnded = () => current.session?.account && current.token ? browserSessionActive(current.token).then(active => !active) : false
  const link = current.session?.account
  if (link?.retrieved) return (await privateCartEnded()) ? toCart : savedToAccount
  // F4: an unconfirmed saved-cart lookup is resolved by the account page; review shows none of it, pointer or not.
  if (link?.cartLookup && !current.session?.supplierBuyerId) return (await privateCartEnded()) ? toCart : unverifiedCart
  // A conflict or refusal recorded at sign-in is explained by the account page only. Read here, never consumed.
  if (link?.state === 'conflict' || link?.state === 'denied') return issueView
  let buyer
  try { buyer = current.session && await buyerForCart(current.session) } catch (error) {
    if (error instanceof StoreFailure && error.status === 401) return <div className={recovery}><h1>Sign in to view your cart</h1><p>Use the same account you started with.</p><Link href={signInPath('/store/cart')}>Sign in</Link></div>
    return retry
  }
  if (await privateCartEnded()) return toCart
  if (current.session?.phase === 'complete') return <div className={recovery}><h1>Order placed</h1><p>Your order is ready to view.</p><Link href="/store/confirmation">View confirmation</Link></div>
  if (current.session?.phase === 'completing') return <div className={recovery}><h1>Order status pending</h1><p>Keep this cart while we check your order.</p><Link href="/store/checkout">Check order status</Link></div>
  if (!current.session?.cartId) return current.expired ? toCart : empty
  let cart
  try { cart = await getSessionCart(current.session, buyer?.access) } catch (error) {
    if (await privateCartEnded()) return toCart
    if (error instanceof StoreFailure && error.status === 403) return savedToAccount
    if (error instanceof StoreFailure && error.status === 404) return toCart
    return retry
  }
  if (await privateCartEnded()) return toCart
  if (current.expired || cart.completed_at) return toCart
  const currency = cart.currency_code
  if (!isStoreCurrency(currency)) return <div className={recovery}><h1>Cart currency unavailable</h1><a href="/store/cart/review">Retry</a></div>
  const items = cart.items ?? []
  if (!items.length) return empty
  // B2: said on the line it happened to, and confirmed in the summary.
  const changed = priceChanges(cart, await currentPrices(cart, getProduct))
  const changes = new Map(changed.map(change => [change.id, change]))
  const updated = changed.every(change => items.some(item => item.id === change.id && Number(item.unit_price) === change.to))
  const { notice } = await searchParams
  const count = (amount: number, word: string) => `${amount} ${word}${amount === 1 ? '' : 's'}`
  return <section className={view.journey}>
    {notice === 'prices' && !changes.size && <p role="status" className={styles.notice}>Prices confirmed.</p>}
    <h1>Review your cart</h1>
    <div className={view.columns}>
      <ul className={view.cartLines}>{items.map(item => <li key={item.id}>
        <CartThumbnail sku={item.variant_sku} />
        <div className={view.lineBody}><div className={view.lineHeading}>
          <div><h2>{item.title}</h2><p>{item.variant_title}</p><p>Quantity {item.quantity}</p>
            {changes.has(item.id) && <p>Price changed from {money(changes.get(item.id)!.from, currency)} to {money(changes.get(item.id)!.to, currency)}</p>}</div>
          <strong>{money(item.total, currency)}</strong>
        </div></div>
      </li>)}</ul>
      <aside className={view.paper}>
        <h2>Cart summary</h2>
        <p className={view.summaryCount}>{`${count(items.reduce((units, item) => units + item.quantity, 0), 'item')} in ${count(items.length, 'line')}`}</p>
        <dl className={view.totals}><div><dt>Item subtotal</dt><dd>{money(cart.item_subtotal, currency)}</dd></div></dl>
        {changes.size > 0 && <form className={view.priceAccept} action="/store/cart/action" method="post">
          <p>Prices changed since you added these items. {updated ? 'Totals are updated.' : 'Confirm to update your totals.'}</p>
          <input type="hidden" name="action" value="accept-prices" /><input type="hidden" name="next" value="/store/cart/review" /><input type="hidden" name="prices" value={pricesToken(changed)} />
          <PendingButton icon={<ActionIcon name="forward"/>}>Review changes and continue</PendingButton>
        </form>}
        <Link className={changes.size ? `${view.action} ${view.outline}` : view.action} href="/store/cart"><ActionIcon name="edit"/>Edit cart</Link>
        <p>No payment is taken.</p>
      </aside>
    </div>
  </section>
}
