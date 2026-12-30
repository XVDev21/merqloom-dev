import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import type { SettingsProfile } from './settings-profile'
import styles from './settings-panel.module.css'

// Sign-in routes are handlers, not pages: a plain link, so nothing fetches them ahead of a click.
const login = '/store/account/auth/login'
const logout = '/store/account/auth/logout'

// The signed-in shopper's account: who is signed in, how, and where the password is managed. Nothing is changed here, so
// every control is a plain link, and nothing is said about two-step verification that this page cannot see.
const methods: Record<SettingsProfile['provider'], { name: string; text: string; links?: { href: string; label: string }[] }> = {
  google: { name: 'Google', text: 'Your password and two-step verification are managed in your Google Account.',
    links: [{ href: 'https://myaccount.google.com/security', label: 'Open Google security settings' },
      { href: 'https://myaccount.google.com/signinoptions/two-step-verification', label: 'Open Google 2-Step Verification' }] },
  apple: { name: 'Apple', text: 'Your password and two-step verification are managed in your Apple Account.',
    links: [{ href: 'https://account.apple.com/', label: 'Open your Apple Account' }] },
  // The reset mode asks the sign-in route for the sign-in page even while a sign-in is still active.
  password: { name: 'Email and password', text: 'To change your password, open the sign-in page and choose Forgot password. Two-step verification cannot be managed here.',
    links: [{ href: login + '?mode=reset', label: 'Open the sign-in page' }] },
  other: { name: 'Another sign-in provider', text: 'Manage your password and two-step verification with the provider you used to sign in.' },
}

export default function SettingsPanel({ profile }: { profile: SettingsProfile }) {
  const { name, email, emailVerified, orders } = profile
  const method = methods[profile.provider] ?? methods.other
  return <section className={styles.settings}>
    <div className={styles.intro}>
      <p>Shopper account</p>
      <h1>Your account</h1>
    </div>
    <div className={styles.cards}>
      <section className={styles.card} aria-labelledby="settings-details">
        <h2 id="settings-details"><ActionIcon name="account"/>Personal details</h2>
        {name || email ? <dl>
          {name && <div><dt>Name</dt><dd>{name}</dd></div>}
          {email && <div><dt>Email</dt><dd>{email}{emailVerified !== undefined && <small>{emailVerified ? 'Verified' : 'Not verified'}</small>}</dd></div>}
        </dl> : <p>Your sign-in provider did not share a name or email.</p>}
      </section>
      <section className={styles.card} aria-labelledby="settings-method">
        <h2 id="settings-method"><ActionIcon name="sign-in"/>Sign-in method</h2>
        <p className={styles.method}>{method.name}</p>
        <h3>Password and two-step verification</h3>
        <p>{method.text}</p>
        {method.links && <div className={styles.links}>{method.links.map(link =>
          <a key={link.href} className={styles.link} href={link.href}>{link.label}<ActionIcon name="forward"/></a>)}</div>}
      </section>
      {orders && <section className={styles.card} aria-labelledby="settings-orders">
        <h2 id="settings-orders"><ActionIcon name="orders"/>Your orders</h2>
        <Link className={styles.link} href="/store/account/orders">Order history<ActionIcon name="forward"/></Link>
      </section>}
    </div>
    {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- the sign-out handler must not be fetched ahead of a click */}
    <a className={styles.link} href={logout}><ActionIcon name="sign-out"/>Sign out</a>
  </section>
}
