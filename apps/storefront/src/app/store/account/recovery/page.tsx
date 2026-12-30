import ActionIcon from '../../../components/action-icon'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { appOrigin } from '../auth0'
import { recoveryView } from '../shopper-recovery'
import layout from '../../transaction.module.css'
import styles from '../account.module.css'
import panel from '../entry-panel.module.css'

export const dynamic = 'force-dynamic'
export const metadata = { title:'Sign in at the store’s address | Merqloom Store', robots:{ index:false, follow:false } }

type Search = Record<string, string | string[] | undefined>

export default async function RecoveryPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [asked, jar, request] = await Promise.all([searchParams, cookies(), headers()])
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(asked)) if (typeof value === 'string') query.set(name, value)
  const view = recoveryView(appOrigin(), request.get('host'), name => jar.has(name), query)
  if (!view) redirect('/store/account')
  return <section className={layout.journey}>
    <div className={styles.panel}>
      <div className={styles.intro}>
        <p>Shopper account</p>
        <h1>Sign in at the store’s address</h1>
        <p>You are using this store at {view.here}. Sign-in works only at {view.there}.</p>
      </div>
      <div className={styles.body}>
        <h2>A cart here stays here</h2>
        <p>Any cart you started at {view.here} stays at this address. It does not move to {view.there} when you sign in there.</p>
        <div className={panel.actions}>
          <a className={layout.action} href={view.signIn}><ActionIcon name="sign-in"/>Continue to sign in</a>
          <a className={styles.secondary} href={view.cart}><ActionIcon name="back"/>Return to cart</a>
        </div>
      </div>
    </div>
  </section>
}
