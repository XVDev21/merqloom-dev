import ActionIcon from '../../../components/action-icon'
import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { buyerReturn } from '../../buyer-session'
import PendingButton from '../../pending-button'
import styles from '../../store.module.css'
import { supplierProofKey } from '../../supplier-config'
import view from '../../transaction.module.css'
import { otherActorHome } from '../../../active-session'
import { shopperActive } from '../auth0'
import { activeSupplierBuyer } from './active-supplier'

export const dynamic = 'force-dynamic'
export const metadata = {title:'Sign in | Merqloom Store', robots:{index:false, follow:false}}

export default async function SignInPage({searchParams}: {searchParams:Promise<{next?:string; error?:string}>}) {
  if (!supplierProofKey()) notFound()
  // The cart never redirects here, so this cannot loop. Some pages that ask for this sign-in would.
  if (await activeSupplierBuyer()) redirect('/store/cart')
  // SESSION + TOAST v1: a shopper or merchant session sees no supplier sign-in.
  const elsewhere = await otherActorHome('supplier', shopperActive)
  if (elsewhere) redirect(elsewhere)
  const {next,error} = await searchParams
  return <section className={view.journey}>
    <Link className={view.returnLink} href="/store">Back to store</Link>
    <h1>Sign in</h1>
    <p>Use your account to place a supplier order or view its status.</p>
    {error && <p className={styles.error} role="alert">{error === 'service'
      ? 'Sign-in is temporarily unavailable. Please try again.' : 'Check your email and password and try again.'}</p>}
    <form className={styles.checkoutForm} action="/store/account/sign-in/action" method="post">
      <input type="hidden" name="next" value={buyerReturn(next)} />
      <label className={styles.field}>Email <input type="email" name="email" autoComplete="username" maxLength={120} required /></label>
      <label className={styles.field}>Password <input type="password" name="password" autoComplete="current-password" maxLength={1024} required /></label>
      <PendingButton pending="Signing in…" icon={<ActionIcon name="sign-in"/>}>Sign in</PendingButton>
    </form>
  </section>
}
