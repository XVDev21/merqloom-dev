// B4: how this shopper signs in, and signing out of this device. Only what the sign-in itself shows is stated.
import Link from 'next/link'
import { redirect } from 'next/navigation'
import ActionIcon from '../../../components/action-icon'
import { buyerAuth, shopperActive } from '../auth0'
import { shopperSignIn } from '../orders/shopper'
import styles from '../settings-panel.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Account security | Merqloom Store', robots:{ index:false, follow:false } }

const path = '/store/account/security'
// The subject's prefix names the sign-in connection. The subject itself and the email are never shown.
const method = (sub:string) => sub.startsWith('google-oauth2|') ? 'Google' : sub.startsWith('auth0|') ? 'Email and password' : 'Your sign-in provider'

export default async function AccountSecurity() {
  const session = await shopperActive() ? await buyerAuth()?.getSession().catch(() => null) : null
  if (!session) redirect(shopperSignIn(path))
  return <section className={styles.settings}>
    <div className={`${styles.intro} ${styles.long}`}><p>Shopper account</p><h1>Account security</h1></div>
    <div className={styles.cards}>
      <section className={styles.card} aria-labelledby="method-title">
        <h2 id="method-title"><ActionIcon name="sign-in"/>How you sign in</h2>
        <p className={styles.method}>{method(session.user.sub)}</p>
      </section>
      <section className={styles.card} aria-labelledby="device-title">
        <h2 id="device-title"><ActionIcon name="sign-out"/>This device</h2>
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the sign-out handler must not be fetched ahead of a click */}
        <a className={styles.link} href="/store/account/auth/logout">Sign out on this device</a>
      </section>
      <section className={styles.card} aria-labelledby="linked-title">
        <h2 id="linked-title"><ActionIcon name="account"/>Connected accounts</h2>
        <p>Linking more sign-in methods is coming.</p>
      </section>
    </div>
    <p className={styles.more}><Link className={styles.link} href="/store/account" prefetch={false}>Back to your account</Link></p>
  </section>
}
