import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import { buyerAuth, buyerRoutes, socialConnections } from './auth0'
import { buyerAccountExpired, buyerRevoke, buyerRevoked, buyerSubject, cartLookupPath, ownedCartState, ownershipEnabled,
  savedCartView, ownerCartEditView, type OwnerCartEditView, type SavedCartView } from './ownership'
import CartEditPanel from './cart-edit-panel'
import { browserSession, disconnectSession, readSession, saveSession, withSessionLock, type Session } from '../session'
import { isSimulationCheckout } from '../checkout-mode'
import { getSessionCart } from '../buyer-session'
import { isStoreCurrency, money, type Cart } from '../cart-native'
import { CartThumbnail } from '../product-image'
import PendingButton from '../pending-button'
import view from '../transaction.module.css'
import styles from './account.module.css'
import EntryPanel, { entryView, type EntryState } from './entry-panel'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Shopper account | Merqloom Store', robots:{index:false, follow:false} }

// The one-time view is cleared from a fresh read under the session lock, never by saving this render's older copy. Signed out,
// replaced, expired or showing another view by then: nothing is written. Lock held or store failing: the view stays.
async function consumeEntry(token: string, shown: NonNullable<Session['entry']>) {
  await withSessionLock(token, async () => {
    const current = await browserSession(token)
    if (current.expired || current.session?.entry !== shown) return
    delete current.session.entry
    await saveSession(token, current.session)
  }).catch(() => {})
}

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

async function CartSummary({ owned }: { owned?: Cart }) {
  // An account-owned cart is passed in only after its ownership check.
  const result = owned ? { cart: owned, message: undefined } : await readCartSummary().catch(() => null)
  if (!result) return <p role="alert">Your cart could not be loaded. Return to your cart to try again.</p>
  if (!result.cart) return <p>{result.message}</p>
  return <CartLines cart={result.cart}/>
}

function CartLines({ cart }: { cart: Cart }) {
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

// The regular account uses the current browser cart. Protected carts keep the
// ownership checks and dedicated recovery panels below.
async function ShopperHome({ email }: { email?: string }) {
  const result = await readCartSummary().catch(() => null)
  const cart = result?.cart
  return <section className={view.journey}>
    <div className={styles.panel}>
      <div className={styles.intro}>
        <p>Shopper account</p>
        <h1>Your account</h1>
        <div className={styles.identity}>
          <ActionIcon name="account"/>
          <div>Signed in{email && <> as<strong>{email}</strong></>}</div>
        </div>
        <a className={styles.secondary} href={buyerRoutes.logout}><ActionIcon name="sign-out"/>Sign out</a>
      </div>
      <div className={styles.body}>
        <h2>Your cart summary</h2>
        {cart ? <>
          <CartLines cart={cart}/>
          <p>Review only. No order or payment has been submitted.</p>
          <Link className={view.action} prefetch={false} href="/store/cart/review"><ActionIcon name="cart"/>Review cart</Link>
          <Link className={styles.secondary} href="/store/cart"><ActionIcon name="edit"/>Edit cart</Link>
        </> : <>
          {result ? <p>{result.message}</p> : <p role="alert">Your cart could not be loaded.</p>}
          <Link className={view.action} href="/store/cart"><ActionIcon name="cart"/>View cart</Link>
        </>}
        <Link className={styles.shopLink} href="/store">Continue shopping</Link>
      </div>
    </div>
  </section>
}

// CART-EDIT: the adopted cart's price notice, said only beside verified totals.
const PRICES_CHECKED = 'Your cart is saved to your account. Prices were checked again, so review it before you continue.'

// F4: the cart this account saved on another device. Each answer has its own words; none of them falls back to the guest cart.
function SavedCart({ view: saved }: { view: Exclude<SavedCartView, { kind: 'revoked' } | { kind: 'unconfirmed' }> }) {
  return <div data-saved-cart={saved.kind}>
    {saved.kind === 'saved' ? <>
      <p role="status">This is the cart saved to your account.</p>
      <CartSummary owned={saved.cart}/>
      <p>Review only. No order or payment has been submitted.</p>
    </> : saved.kind === 'none' ? <p role="status">Your account has no saved cart.</p> : <>
      <p role="alert">We couldn&apos;t load your saved cart right now.</p>
      <form className={styles.actions} method="post" action={cartLookupPath}><PendingButton pending="Trying…" icon={<ActionIcon name="refresh"/>}>Try again</PendingButton></form>
    </>}
  </div>
}

export default async function AccountPage({searchParams}:{searchParams:Promise<{error?:string; r?:string|string[]}>}) {
  // `error` comes from a failed sign-in. `r` is an opaque value an edit action put on its own redirect: it only lets the
  // view find that submit's answer, once. Neither is printed.
  const {error, r} = await searchParams
  const auth = buyerAuth()
  let session = auth && await auth.getSession()
  let state: EntryState | undefined
  let owned: Cart | undefined
  let saved: SavedCartView | null = null
  let edit: OwnerCartEditView | null = null
  const ownership = ownershipEnabled()
  if (session && !ownership && !isSimulationCheckout()) return <ShopperHome email={session.user.email}/>
  if (ownership) {
    const browser = await readSession()
    const notice = await buyerAccountExpired(browser, session ? { sub: session.user.sub, sid: session.internal.sid } : undefined)
    if (session && await buyerRevoked(session.internal.sid)) session = null
    if (notice) return <EntryPanel view={entryView('expired')}/>
    const {token, session:store} = browser
    const link = store?.account
    if (store?.entry) {
      // A one-time view. An expired link also ends the sign-in that created it.
      state = store.entry
      if (state === 'expired' && session) await buyerRevoke(session.internal.sid)
      if (token) await consumeEntry(token, store.entry)
    } else if (session) {
      // Only the buyer this browser session was linked to sees what it recorded.
      if (link && link.subject !== buyerSubject(session.user.sub)) state = 'denied'
      // One check per render, and before anything else that could show a cart.
      else if (link && token && store) {
        const buyer = { sub: session.user.sub, email: session.user.email, sid: session.internal.sid, createdAt: session.internal.createdAt }
        // An editable saved cart has one view, which does the ownership checks itself. Asked even with editing off: the view
        // decides what a switched-off cart may show.
        edit = await ownerCartEditView(token, store, buyer, typeof r === 'string' ? r : undefined)
        if (!edit) saved = await savedCartView(token, store, buyer)
        // Totals that cannot be confirmed: a legacy read gives no amounts, and the same read-only view answers.
        if (saved?.kind === 'unconfirmed') { edit = { state:'read-failed', pendingEdit:false }; saved = null }
      }
      // Revoked: this sign-in is over, from this very render.
      if (saved?.kind === 'revoked') session = null
      else if (!edit && !saved && !state && link) {
        const checked = token && store ? await ownedCartState(token, store, { sub: session.user.sub, email: session.user.email,
          sid: session.internal.sid, createdAt: session.internal.createdAt }) : null
        if (checked === 'refused') state = 'denied'
        else if (checked === 'unconfirmed') edit = { state:'read-failed', pendingEdit:false }
        else {
          owned = checked?.cart
          if (link.state !== 'linked') state = link.state === 'adopted' ? 'ready' : link.state
        }
      }
    } else if (token && link) {
      // The sign-in is gone but this session still belongs to it.
      state = 'expired'
      await disconnectSession(token)
    }
    // The sign-in ended around an edit: no cart, and nothing about the change (the next person here may not be its owner).
    if (edit?.state === 'access') return <EntryPanel view={entryView('expired')}/>
    if (state === 'expired' || state === 'cancelled') return <EntryPanel view={entryView(state)}/>
    if (session && (state === 'conflict' || state === 'denied')) return <EntryPanel view={entryView(state)} email={session.user.email} signedIn/>
  }
  const connections = socialConnections()
  // Only a sign-in that works is offered.
  const providers = auth ? (['google','apple'] as const).filter(provider => connections[provider]) : []
  const adopted = state === 'ready'
  if (session && edit) {
    // Amounts are formatted only for a view whose totals are verified.
    const priced = edit.state === 'ready' && edit.totals === 'verified' ? edit : undefined
    return <EntryPanel view={entryView('ready')} email={session.user.email}
      notice={edit.state === 'ready' && edit.adopted ? (priced ? PRICES_CHECKED : 'Your cart is saved to your account.') : undefined}>
      <CartEditPanel view={edit} amounts={priced && { lines: Object.fromEntries(priced.lines.map(line => [line.id, money(line.total, priced.currency)])),
        subtotal: money(priced.subtotal, priced.currency) }}/>
      <a className={styles.secondary} href={buyerRoutes.logout}><ActionIcon name="sign-out"/>Sign out</a>
    </EntryPanel>
  }
  if (session && saved && saved.kind !== 'revoked') return <EntryPanel view={entryView('ready')} email={session.user.email}>
    <SavedCart view={saved}/>
    <a className={styles.secondary} href={buyerRoutes.logout}><ActionIcon name="sign-out"/>Sign out</a>
  </EntryPanel>
  if (session) return <EntryPanel view={entryView('ready')} email={session.user.email}
    notice={adopted ? PRICES_CHECKED : undefined}>
    <CartSummary owned={owned}/>
    <p>Review only. No order or payment has been submitted.</p>
    {!owned && <Link className={view.action} href="/store/cart"><ActionIcon name="edit"/>Edit cart</Link>}
    <a className={styles.secondary} href={buyerRoutes.logout}><ActionIcon name="sign-out"/>Sign out</a>
  </EntryPanel>
  return <EntryPanel view={entryView(auth ? 'signed-out' : 'unavailable')}
    notice={auth && error === 'auth' ? 'Sign-in could not be completed. Try again or return to your cart.' : undefined}>
    {auth ? <div className={styles.actions} data-saved-cart={saved?.kind}>
      <a className={view.action} href={buyerRoutes.login}><ActionIcon name="sign-in"/>Sign in</a>
      <a className={styles.secondary} href={buyerRoutes.login+'?mode=signup'}><ActionIcon name="user-plus"/>Create an account</a>
    </div> : <div className={styles.actions}><button disabled><ActionIcon name="sign-in"/>Sign in</button><button disabled><ActionIcon name="user-plus"/>Create an account</button></div>}
    {providers.length > 0 && <div className={styles.social}>{providers.map(provider =>
      <a key={provider} href={buyerRoutes.login+'?provider='+provider}>Continue with {provider === 'google' ? 'Google' : 'Apple'}</a>)}</div>}
  </EntryPanel>
}
