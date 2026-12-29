import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import PendingButton from '../pending-button'
import { buyerRoutes } from './auth0'
import layout from '../transaction.module.css'
import styles from './account.module.css'
import panel from './entry-panel.module.css'

// The buyer half of the state and destination allowlist in docs/handoffs/c1-entry.json.
const actions = {
  'signed-out': '/store/account/auth/login',
  ready: '/store/account',
  denied: '/store/cart',
  expired: '/store/account/auth/login',
  cancelled: '/store/cart',
  unavailable: '/store/account',
  retry: '/store/account',
  conflict: '/store/cart',
} as const

export type EntryState = keyof typeof actions
export type EntryView = { version: 1; audience: 'buyer'; state: EntryState; action: (typeof actions)[EntryState] }

export function entryView(state: EntryState): EntryView {
  return { version: 1, audience: 'buyer', state, action: actions[state] }
}

const copy: Record<EntryState, { title: string; lead?: string; heading: string; text?: string }> = {
  'signed-out': { title: 'Continue with your account', lead: 'Sign in or create an account to review the items in your cart.', heading: 'Sign in or sign up' },
  ready: { title: 'Your cart summary', lead: 'Review the items in your cart.', heading: 'Items in this cart' },
  denied: { title: 'Your account', heading: 'This account view is not available', text: 'Return to your cart to continue.' },
  expired: { title: 'Your account', heading: 'Your sign-in expired', text: 'Sign in again to continue.' },
  cancelled: { title: 'Your account', heading: 'Sign-in was cancelled', text: 'You can return to your cart.' },
  unavailable: { title: 'Continue with your account', lead: 'Sign in or create an account to review the items in your cart.', heading: 'Sign in or sign up', text: 'Account sign-in is temporarily unavailable. Your cart stays in this browser.' },
  retry: { title: 'Your account', heading: 'Your account did not load', text: 'Try loading it again.' },
  conflict: { title: 'Your guest cart is still here', heading: 'Your account already has an open cart', text: 'Nothing was merged or replaced. The items in this browser are still in your guest cart. Signing out disconnects this guest cart from this browser.' },
}

function allowed(value: EntryView) {
  return value.version === 1 && value.audience === 'buyer' && Object.hasOwn(actions, value.state) && actions[value.state] === value.action
}

// Children are the existing controls of the signed-out, ready and unavailable views.
export default function EntryPanel({ view, email, notice, signedIn: hasSession, children }: {
  view: EntryView; email?: string; notice?: string; signedIn?: boolean; children?: React.ReactNode
}) {
  // Anything outside the allowlist gets the neutral view and none of the caller's content.
  const valid = allowed(view)
  const { state, action } = valid ? view : entryView('denied')
  const { title, lead, heading, text } = copy[state]
  const signedIn = state === 'ready' || state === 'conflict' ? 'Signed in' + (email ? ' as ' + email : '') + '.' : undefined
  const intro = [signedIn, lead].filter(Boolean).join(' ')
  return <section className={layout.journey}>
    {/* The conflict view offers exactly its two actions. */}
    {state !== 'conflict' && <Link href="/store/cart" className={layout.returnLink}>← Back to cart</Link>}
    <div className={styles.panel}>
      <div className={styles.intro}>
        <p>Shopper account</p>
        <h1>{title}</h1>
        {intro && <p>{intro}</p>}
      </div>
      <div className={styles.body}>
        <h2>{heading}</h2>
        {text && <p role="status">{text}</p>}
        {valid && notice && <p role="status">{notice}</p>}
        {state === 'conflict' ? <div className={panel.actions}>
          <a className={layout.action} href={action}><ActionIcon name="back"/>Return to this cart</a>
          <a className={styles.secondary} href={buyerRoutes.logout}><ActionIcon name="sign-out"/>Sign out</a>
        </div> : state === 'denied' || state === 'cancelled' ? <div className={panel.actions}>
          <a className={layout.action} href={action}><ActionIcon name="back"/>Return to cart</a>
          {/* A signed-in buyer on a shared device must be able to leave a denied view. */}
          {valid && state === 'denied' && hasSession && <a className={styles.secondary} href={buyerRoutes.logout}><ActionIcon name="sign-out"/>Sign out</a>}
        </div> : state === 'expired' ? <div className={panel.actions}>
          <a className={layout.action} href={action}><ActionIcon name="sign-in"/>Sign in again</a>
        </div> : state === 'retry' ? <form className={panel.actions} action={action} method="get">
          <PendingButton pending="Loading…" icon={<ActionIcon name="refresh"/>}>Try again</PendingButton>
        </form> : <>
          {state === 'unavailable' && <form className={panel.actions} action={action} method="get">
            <PendingButton pending="Loading…" icon={<ActionIcon name="refresh"/>}>Try again</PendingButton>
          </form>}
          {valid && children}
        </>}
      </div>
    </div>
  </section>
}
