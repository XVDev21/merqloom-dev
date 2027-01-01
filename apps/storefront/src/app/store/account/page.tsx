import Link from 'next/link'
import { redirect } from 'next/navigation'
import { otherActorHome } from '../../active-session'
import ActionIcon from '../../components/action-icon'
import { buyerAuth, buyerRoutes, socialConnections } from './auth0'
import { buyerAccountExpired, buyerRevoke, buyerRevoked, buyerSubject, ownershipEnabled, shopperProfile } from './ownership'
import { disconnectSession, readSession } from '../session'
import { consumeEntry } from './entry-notice'
import { settingsProfile } from './settings-profile'
import { addressBook } from './addresses'
import AccountFrame from './account-frame'
import SettingsPanel, { profileQuery } from './settings-panel'
import view from '../transaction.module.css'
import styles from './account.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Shopper account | Merqloom Store', robots:{index:false, follow:false} }

export default async function AccountPage({searchParams}:{searchParams:Promise<{error?:string; profile?:string|string[]; fields?:string|string[]}>}) {
  const {error, profile, fields} = await searchParams
  const auth = buyerAuth()
  let session = auth && await auth.getSession()
  const ownership = ownershipEnabled()
  let notice = error === 'auth' ? 'Sign-in could not be completed. Try again.' : undefined
  if (ownership) {
    const browser = await readSession()
    const expired = await buyerAccountExpired(browser, session ? {sub:session.user.sub, sid:session.internal.sid} : undefined)
    if (session && await buyerRevoked(session.internal.sid)) session = null
    const {token, session:store} = browser
    if (expired) {
      notice = 'Your sign-in expired'
      session = null
    } else if (store?.entry) {
      const ended = store.entry === 'expired'
      if (ended && session) await buyerRevoke(session.internal.sid)
      if (token) await consumeEntry(token, store.entry)
      notice = ended ? 'Your sign-in expired' : 'Sign-in was cancelled'
      if (ended) session = null
    } else if (!session && token && store?.account) {
      await disconnectSession(token)
      notice = 'Your sign-in expired'
    } else if (session && store?.account && store.account.subject !== buyerSubject(session.user.sub)) {
      notice = 'Please sign in again to view your account.'
      session = null
    }
  }
  if (session) {
    // PROFILE: the saved details are read for this sign-in only, after the guards above. Any doubt shows no form: switched
    // off where saving is not set up, otherwise a failed read that can be tried again.
    const saved = ownership ? await shopperProfile({sub:session.user.sub, sid:session.internal.sid}, {purpose:'profile'}).catch(() => 'unavailable' as const) : 'unavailable'
    // B1-U2: the address book is offered only when its own list answers; any other answer leaves the page as it was.
    const book = ownership && typeof (await addressBook({sub:session.user.sub, sid:session.internal.sid}, {purpose:'addresses'}).catch(() => 'unavailable' as const)) !== 'string'
    return <AccountFrame current="/store/account" addresses={book}>
      {notice && <p role="status">{notice}</p>}
      <SettingsPanel profile={settingsProfile(session.user, ownership)}
        details={{profile:typeof saved === 'string' ? null : saved.profile, ...profileQuery(profile, fields)}}
        failed={ownership && typeof saved === 'string'}
        addressBook={book}/>
    </AccountFrame>
  }
  // SESSION + TOAST v1: a merchant or supplier session with no shopper session is sent to its own home, never offered the shopper
  // sign-in. Neither home redirects here, so this cannot loop; an unreadable session counts as none and shows the sign-in.
  const elsewhere = await otherActorHome('shopper', null)
  if (elsewhere) redirect(elsewhere)
  const connections = socialConnections()
  const providers = auth ? (['google','apple'] as const).filter(provider => connections[provider]) : []
  return <section className={view.journey}>
    <div className={styles.panel}>
      <div className={styles.intro}>
        <p>Shopper account</p>
        <h1>Continue with your account</h1>
        <p>Sign in to view your personal details and security settings.</p>
      </div>
      <div className={styles.body}>
        <h2>Sign in or sign up</h2>
        {notice && <p role="status">{notice}</p>}
        {auth ? <div className={styles.actions}>
          <a className={view.action} href={buyerRoutes.login}><ActionIcon name="sign-in"/>Sign in</a>
          <a className={styles.secondary} href={buyerRoutes.login+'?mode=signup'}><ActionIcon name="user-plus"/>Create an account</a>
        </div> : <>
          <p role="alert">Account sign-in is temporarily unavailable.</p>
          <Link prefetch={false} className={styles.secondary} href="/store/account"><ActionIcon name="refresh"/>Try again</Link>
        </>}
        {providers.length > 0 && <div className={styles.social}>{providers.map(provider =>
          <a key={provider} href={buyerRoutes.login+'?provider='+provider}>Continue with {provider === 'google' ? 'Google' : 'Apple'}</a>)}</div>}
      </div>
    </div>
  </section>
}
