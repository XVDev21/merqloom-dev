/* eslint-disable @next/next/no-html-link-for-pages -- Retry must issue a fresh document request. */
import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import Image from 'next/image'
import { isSimulationCheckout } from '../checkout-mode'
import OrderTotals from '../order-totals'
import { CartThumbnail } from '../product-image'
import view from '../transaction.module.css'
import { shopperEmail } from '../account/identity'
import { isStoreCurrency, money, StoreFailure, supplierAvailable } from '../cart-native'
import { buyerForCart, getSessionCart, signInPath } from '../buyer-session'
import PendingButton from '../pending-button'
import { currentPrices, pricesToken, priceChanges } from './price-change'
import { lineStock } from './line-stock'
import SaveForLater from './save-for-later'
import { getProduct, isSupplierProofProduct } from '../catalog'
import { browserSessionActive, readSession } from '../session'
import styles from '../store.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Cart | Merqloom Store', robots: { index: false, follow: false } }

const messages: Record<string, string> = {
  expired: 'This cart is no longer available. Start a new cart to continue.',
  unavailable: 'That item or quantity is no longer available. Check the available stock and try again.',
  separate: 'This item requires a separate order. Finish the items in your cart or remove them before starting another order.',
  quantity: 'Enter a whole quantity of at least one.',
  invalid: 'That cart change could not be applied. Please try again.',
  busy: 'A cart change is already in progress. Please wait and try again.',
  service: 'Your cart is temporarily unavailable. Please try again.',
  account: 'This cart is saved to your account and cannot be changed here yet.',
  remove: 'Items can’t be removed from this cart. Your cart has not changed.',
  prices: 'Prices changed again. Check the new prices, then confirm.',
}
function Reset() {
  return <form action="/store/cart/action" method="post"><input type="hidden" name="action" value="reset" /><PendingButton icon={<ActionIcon name="add-to-cart"/>}>Start a new cart</PendingButton></form>
}
// Every full-screen cart message wraps its heading when text is enlarged.
const recovery = `${styles.message} ${styles.cartRecovery}`
export default async function CartPage({ searchParams }: { searchParams: Promise<{ error?: string; notice?: string }> }) {
  const simulation = isSimulationCheckout()
  const search = await searchParams
  let current: Awaited<ReturnType<typeof readSession>>
  try { current = await readSession() } catch { return <div className={recovery}><h1>Cart temporarily unavailable</h1><p>Please try again.</p><a href="/store/cart">Retry cart</a></div> }
  const privateCartEnded = () => current.session?.account && current.token ? browserSessionActive(current.token).then(active => !active) : false
  const unavailable = <div className={recovery}><h1>Cart unavailable</h1><Reset /></div>
  const savedToAccount = <div className={recovery}><h1>Saved to your account</h1><p>This cart is saved to your account.</p><Link href="/store/account/saved-cart">Go to your account</Link></div>
  // F4: the saved-cart lookup is unconfirmed. Nothing here may say the cart was saved; the account page offers the retry.
  const link = current.session?.account
  const unverified = Boolean(link?.cartLookup && !current.session?.supplierBuyerId && (current.session?.cartId || link.cartLookup === 'unavailable'))
  const unverifiedCart = <div className={recovery}><h1>Cart temporarily unavailable</h1><p>We couldn’t verify this cart. Go to your account to try again.</p><Link href="/store/account/saved-cart">Go to your account</Link></div>
  // F4: a cart found for the account on another device is shown by the account page only. Nothing is read for it here.
  if (link?.retrieved) return (await privateCartEnded()) ? unavailable : savedToAccount
  // With no pointer a change is refused, so an empty cart would be a dead end.
  if (unverified && !current.session?.cartId) return (await privateCartEnded()) ? unavailable : unverifiedCart
  let buyer
  try { buyer = current.session && await buyerForCart(current.session) } catch (error) {
    if (error instanceof StoreFailure && error.status === 401) return <div className={recovery}><h1>Sign in to view your cart</h1><p>Use the same account you started with.</p><Link href={signInPath('/store/cart')}>Sign in</Link></div>
    return <div className={recovery}><h1>Cart temporarily unavailable</h1><a href="/store/cart">Retry cart</a></div>
  }
  if (await privateCartEnded()) return unavailable
  if (current.session?.phase === 'complete') return <div className={recovery}><h1>Order placed</h1><p>Your order is ready to view.</p><Link href="/store/confirmation">View confirmation</Link><Reset /></div>
  if (current.session?.phase === 'completing') return <div className={recovery}><h1>Order status pending</h1><p>Keep this cart while we check your order.</p><Link href="/store/checkout">Check order status</Link></div>
  let cart
  try { cart = current.session?.cartId ? await getSessionCart(current.session, buyer?.access) : undefined } catch (error) {
    if (await privateCartEnded()) return unavailable
    if (error instanceof StoreFailure && error.status === 403) return unverified ? unverifiedCart : savedToAccount
    if (error instanceof StoreFailure && error.status === 404) return <div className={recovery}><h1>Cart unavailable</h1><p>This cart has expired or is no longer available.</p><Reset /></div>
    return <div className={recovery}><h1>Cart temporarily unavailable</h1><p>Please try again.</p><a href="/store/cart">Retry cart</a></div>
  }
  if (await privateCartEnded()) return unavailable
  if (current.expired || cart?.completed_at) return <div className={recovery}><h1>Cart unavailable</h1><p>This cart has expired or is no longer available.</p><Reset /></div>
  const currency = cart?.currency_code
  if (cart && !isStoreCurrency(currency)) return <div className={recovery}><h1>Cart currency unavailable</h1><a href="/store/cart">Retry cart</a></div>
  // The header's sign-in signal. It only chooses the summary's words; it grants and checks nothing.
  const signedIn = !simulation && Boolean(cart?.items?.length) && Boolean(await shopperEmail())
  const count = (amount: number, word: string) => `${amount} ${word}${amount === 1 ? '' : 's'}`
  // A conflict or refusal recorded at sign-in is explained by the account page only. Read here, never consumed.
  const issue = signedIn && (link?.state === 'conflict' || link?.state === 'denied')
  // CR1: an ordinary editable cart, signed in, with nothing to resolve first, can be reviewed read-only.
  const reviewable = signedIn && !issue && !unverified
  // B2: a price that changed since its line was added is said on that line, and the way forward asks once. The action
  // route records the accepted prices and goes where the link would have gone.
  // One read per product serves both the price check and the stock check.
  const lookups = new Map<string, ReturnType<typeof getProduct>>()
  const lookup = async (handle: string) => {
    if (!lookups.has(handle)) lookups.set(handle, getProduct(handle))
    return lookups.get(handle)
  }
  const changed = cart ? priceChanges(cart, await currentPrices(cart, lookup)) : []
  const changes = new Map(changed.map(change => [change.id, change]))
  // A catalog change leaves a line's stored price, and so the totals, as they were until it is confirmed.
  const updated = changed.every(change => cart?.items?.some(item => item.id === change.id && Number(item.unit_price) === change.to))
  // With the cart transfer on, the backend refuses removal from a protected cart. A cart with a customer is not offered
  // Remove; a guest cart keeps it.
  const fixedLines = process.env.MERQLOOM_C1_CART_TRANSFER_PROOF === 'yes' && Boolean(cart?.customer)
  // Milestone B section 3: a line that can't be bought blocks only itself. Checkout stays refused until it is dealt with.
  const access = buyer?.access
  const stock = new Map(await Promise.all((cart?.items ?? []).map(async item => [item.id, await lineStock(item, cart!.currency_code, lookup,
    product => access ? isSupplierProofProduct(product) : product.metadata?.source === 'direct',
    access && ((variantId, quantity) => supplierAvailable(access.publishableKey, variantId, quantity)))] as const)))
  const blocked = cart?.items?.find(item => stock.get(item.id))
  // A protected cart offers nothing to do on the line, so the note doesn't ask for it.
  const blockedNote = blocked && <>{blocked.title} is {stock.get(blocked.id) === 'short' ? 'short of stock' : 'unavailable'}{fixedLines && stock.get(blocked.id) !== 'short' ? ', so this cart can’t be checked out. ' : '. '}<a href={`#line-${blocked.id}`}>See the item</a>{fixedLines && stock.get(blocked.id) !== 'short' ? '.' : ' to continue.'}</>
  const onward = (next: string, link: React.ReactNode) => changes.size ? <form className={view.priceAccept} action="/store/cart/action" method="post">
    <p>Prices changed since you added these items. {updated ? 'Totals are updated.' : 'Confirm to update your totals.'}</p>
    <input type="hidden" name="action" value="accept-prices" /><input type="hidden" name="next" value={next} /><input type="hidden" name="prices" value={pricesToken(changed)} />
    <PendingButton icon={<ActionIcon name="forward"/>}>Review changes and continue</PendingButton>
  </form> : link
  return <section className={view.journey}>
    {search.error && messages[search.error] && !(unverified && search.error === 'account') && <p className={styles.error} role="alert">{search.error === 'unavailable' && blockedNote || messages[search.error]}</p>}
    {search.notice === 'updated' && <p role="status" className={styles.notice}>Cart updated.</p>}
    {search.notice === 'prices' && !changes.size && <p role="status" className={styles.notice}>Prices confirmed.</p>}
    {!cart?.items?.length || !isStoreCurrency(currency) ? <div className={view.emptyCart}>
      <div><h1>Your cart is empty</h1><Link className={view.action} href="/store"><ActionIcon name="shop"/>Browse products</Link></div>
      <Image src="/studio/concept-visualization.webp" alt="Birch desk tray and canvas pouch" width={1400} height={934} priority />
    </div> : <>
      <h1>Your cart</h1>
      <div className={view.columns}>
        <ul className={view.cartLines}>{cart.items.map(item => {
          const short = stock.get(item.id) === 'short', gone = stock.get(item.id) === 'unavailable'
          const name = `${item.title} ${item.variant_title}`
          return <li key={item.id} id={`line-${item.id}`}>
          <CartThumbnail sku={item.variant_sku} />
          <div className={view.lineBody}><div className={view.lineHeading}><div><h2>{item.title}</h2><p>{item.variant_title}</p></div><strong>{money(item.total, currency)}</strong></div>
          {changes.has(item.id) && <p>Price changed from {money(changes.get(item.id)!.from, currency)} to {money(changes.get(item.id)!.to, currency)}</p>}
          {gone && <p><strong>Unavailable.</strong> This item can’t be bought right now.</p>}
          {short && <p><strong>Not enough stock for this quantity.</strong></p>}
          <div className={styles.lineActions}>
            {!gone && <form action="/store/cart/action" method="post"><input type="hidden" name="action" value="update" /><input type="hidden" name="line_id" value={item.id} /><label>Quantity <input type="number" name="quantity" min="1" step="1" defaultValue={item.quantity} required /></label><PendingButton pending="Updating…" icon={<ActionIcon name="update"/>}>Update</PendingButton></form>}
            {!fixedLines && (gone || short) && item.product_handle && <SaveForLater handle={item.product_handle} lineId={item.id} name={name} />}
            {fixedLines ? <p>Items can’t be removed here.{!gone && ' You can change quantities.'}</p> : <form action="/store/cart/action" method="post"><input type="hidden" name="action" value="remove" /><input type="hidden" name="line_id" value={item.id} /><PendingButton pending="Removing…" icon={<ActionIcon name="remove"/>}>Remove<span className={view.srOnly}> {item.title} {item.variant_title}</span></PendingButton></form>}
          </div>
          </div>
        </li>
        })}</ul>
        <aside className={view.paper}>
          <h2>{simulation ? 'Order summary' : 'Cart summary'}</h2>
          {signedIn && <p className={view.summaryCount}>{`${count(cart.items.reduce((units, item) => units + item.quantity, 0), 'item')} in ${count(cart.items.length, 'line')}`}</p>}
          {simulation ? <OrderTotals currency={currency} items={cart.item_subtotal} shipping={cart.shipping_methods?.length ? cart.shipping_total : 'Calculated at checkout'} tax={cart.tax_total} total={cart.total} /> : <dl className={view.totals}><div><dt>Item subtotal</dt><dd>{money(cart.item_subtotal, currency)}</dd></div></dl>}
          {issue && <p className={view.summaryIssue}>There’s an issue with this cart. <Link href="/store/account/saved-cart" prefetch={false}>Review cart issue</Link></p>}
          {blocked && <p className={view.summaryIssue}>{blockedNote}</p>}
          {signedIn ? <>
            {reviewable && onward('/store/cart/review', <Link className={view.action} href="/store/cart/review"><ActionIcon name="forward"/>Review cart</Link>)}
            <p>You can change quantities here. No payment is taken.</p>
          </> : <>
            {simulation ? !blocked && onward('/store/checkout', <Link className={view.action} href="/store/checkout"><ActionIcon name="forward"/>Continue to checkout</Link>)
              // SETTINGS: account mode ends at the signed-in cart. The guest signs in and returns to the read-only review. The
              // sign-in route is a handler, so a plain link: nothing fetches it ahead of a click.
              : onward('/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview', <a className={view.action} href="/store/account/auth/login?returnTo=%2Fstore%2Fcart%2Freview"><ActionIcon name="forward"/>Continue to your account</a>)}
            {!simulation && <p>Sign in or create an account to review this cart. No payment is taken.</p>}
          </>}
        </aside>
      </div>
      <Link className={view.back} href="/store">Continue browsing</Link>
    </>}
  </section>
}
