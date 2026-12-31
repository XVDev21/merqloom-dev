/* eslint-disable @next/next/no-html-link-for-pages -- Retry must issue a fresh document request. */
import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { checkoutCurrency, isStoreCurrency, money, StoreFailure } from '../cart-native'
import { buyerForCart, getSessionCart, signInPath } from '../buyer-session'
import OrderTotals from '../order-totals'
import ReceiptLines from '../receipt-lines'
import view from '../transaction.module.css'
import PendingButton from '../pending-button'
import { browserSessionActive, readSession } from '../session'
import { accountReviewPath } from '../account/review-path'
import styles from '../store.module.css'
import { isSimulationCheckout } from '../checkout-mode'
import CheckoutForm from './checkout-form'
import TestModeNotice from '../test-mode-notice'
import { checkoutFields, type CheckoutField } from './validation'
import { getProduct } from '../catalog'
import { priceGate } from '../cart/price-change'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Checkout | Merqloom Store', robots: { index: false, follow: false } }
const errors: Record<string, string> = {
  uncertain: 'Your order may still be processing. Check its status using the same cart.',
  busy: 'An order request is already processing. Please wait, then check its status.',
  service: 'Checkout is temporarily unavailable. Please try again.',
  payment: 'The payment could not be prepared for this total. Please try again.',
  declined: 'Your order could not be completed. Review your cart and details before trying again.',
  invalid: 'Review your details before placing your order.',
}
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ invalid?: string; error?: string; edit?: string }> }) {
  if (!isSimulationCheckout()) redirect(await accountReviewPath())
  const search = await searchParams
  let current: Awaited<ReturnType<typeof readSession>>
  try { current = await readSession() } catch { return <div className={styles.message}><h1>Checkout temporarily unavailable</h1><p>Please try again.</p><a href="/store/checkout">Retry checkout</a></div> }
  if (!current.session?.cartId) redirect(current.expired ? '/store/cart?error=expired' : '/store/cart')
  if (current.session.account?.adopted || current.session.account?.retrieved) redirect('/store/account/saved-cart')
  let buyer
  try { buyer = await buyerForCart(current.session) } catch (error) {
    if (error instanceof StoreFailure && error.status === 401) redirect(signInPath('/store/checkout'))
    return <div className={styles.message}><h1>Checkout temporarily unavailable</h1><a href="/store/checkout">Retry checkout</a></div>
  }
  if (current.session.phase === 'complete') redirect('/store/confirmation')
  const locked = current.session.phase === 'completing'
  const statusPending = <div className={styles.message}><h1>Order status pending</h1><p>Keep this cart while we check whether your order was placed.</p><form action="/store/checkout/action" method="post"><input type="hidden" name="action" value="complete" /><PendingButton pending="Checking…" autoFocus={Boolean(buyer)} icon={<ActionIcon name="refresh"/>}>Check order status</PendingButton></form></div>
  const ended = () => current.session?.account && current.token ? browserSessionActive(current.token).then(active => !active) : false
  let cart
  try { cart = await getSessionCart(current.session, buyer?.access) } catch (error) {
    if (error instanceof StoreFailure && error.status === 403) redirect('/store/account/saved-cart')
    if (error instanceof StoreFailure && error.status === 404 && current.session.phase !== 'completing') redirect('/store/cart?error=expired')
    if (await ended()) redirect('/store/cart?error=expired')
    if (locked) return statusPending
    return <div className={styles.message}><h1>Checkout temporarily unavailable</h1><p>Keep this cart and try again.</p><a href="/store/checkout">Retry checkout</a></div>
  }
  if (await ended()) redirect('/store/cart?error=expired')
  const invalid = (search.invalid ?? '').split(',').filter((name): name is CheckoutField => checkoutFields.includes(name as CheckoutField))
  const items = cart.items ?? []
  if (!items.length && !locked) redirect('/store/cart')
  // B2: changed prices are confirmed on the cart before checkout (the action checks again before payment).
  // The page uses the same fail-closed gate as the action, so it never shows the form for a cart the action would refuse.
  const gate = locked ? null : await priceGate(cart, getProduct)
  if (gate) redirect(gate)
  const address = cart.shipping_address
  const currency = cart.currency_code
  if (!isStoreCurrency(currency) || currency !== checkoutCurrency(buyer?.access)) return locked ? statusPending : <div className={styles.message}><h1>Checkout currency unavailable</h1><a href="/store/checkout">Retry checkout</a></div>
  const reviewed = current.session.reviewed
  const review = current.session.phase === 'ready' && search.edit !== '1' && reviewed?.currency === currency && reviewed.total === cart.total
  const summary = <aside className={view.paper} aria-label="Order summary">
    <h2>Order summary</h2>
    <ReceiptLines currency={currency} items={items.map(item => ({
      title: item.title, variant: item.variant_title, quantity: item.quantity, total: item.total, sku: item.variant_sku,
    }))} />
    <OrderTotals currency={currency} items={cart.item_subtotal} shippingLabel="Shipping"
      shipping={cart.shipping_methods?.length ? cart.shipping_total : 'Calculated after address'} tax={cart.tax_total} total={cart.total} />
  </aside>
  return <section className={view.journey}>
    <Link className={view.returnLink} href="/store/cart">Back to cart</Link>
    <h1>Checkout</h1>
    <TestModeNotice />
    {search.error && errors[search.error] && <p className={styles.error} role="alert">{errors[search.error]}</p>}
    <div className={view.columns}>
      {(locked || review) && summary}
      <div className={view.decision}>
        {locked ? <><h2>Check your order</h2>
          <p>We haven’t confirmed the result yet. Check the same cart to see whether the order was placed.</p>
          <form action="/store/checkout/action" method="post"><input type="hidden" name="action" value="complete" /><PendingButton pending="Checking…" autoFocus={Boolean(buyer)} icon={<ActionIcon name="refresh"/>}>Check order status</PendingButton></form>
        </> : review ? <>
          <h2>Review your order</h2>
          <div className={view.address}>
            <h3>Contact and delivery details</h3>
            <p>{cart.email}</p><p>{address?.first_name} {address?.last_name}</p>
            <p>{address?.address_1}</p><p>{[address?.city, address?.postal_code].filter(Boolean).join(', ')}</p>
            <p>Philippines</p>
            <Link href="/store/checkout?edit=1">Edit contact and address</Link>
          </div>
          <form action="/store/checkout/action" method="post" className={view.finalAction}>
            <p><span>Order total</span><strong>{money(cart.total, currency)}</strong></p>
            <input type="hidden" name="action" value="complete" /><PendingButton pending="Placing order…" icon={<ActionIcon name="update"/>}>Place test order</PendingButton>
          </form>
        </> : <CheckoutForm testMode initialInvalid={invalid} accountEmail={buyer?.customer.email}
          initialValues={{ email: cart.email ?? '', first_name: address?.first_name ?? '', last_name: address?.last_name ?? '', address_1: address?.address_1 ?? '', city: address?.city ?? '', postal_code: address?.postal_code ?? '' }} />}
      </div>
      {!locked && !review && summary}
    </div>
  </section>
}
