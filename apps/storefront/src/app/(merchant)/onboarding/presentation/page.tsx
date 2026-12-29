import ActionIcon from '../../../components/action-icon'
import { redirect } from 'next/navigation'
import { readPresentation } from '../../session'
import { signOutApplicant, submitPresentation } from '../../actions'
import { signInFor } from '../../../(access)/sign-in/return-path'
import PresentationForm from './presentation-form'
import styles from '../../merchant.module.css'

export const metadata = {title:'Edit presentation | Merqloom',robots:{index:false,follow:false}}

export default async function Editor({searchParams}:{searchParams:Promise<{saved?:string;expired?:string}>}) {
  const query = await searchParams
  const signIn = signInFor('/onboarding/presentation')
  const draft = await readPresentation(false).catch(()=>null)
  if (draft?.status === 'signed-out' && !query.expired) redirect(signIn)
  if (draft?.status === 'expired' || draft?.status === 'signed-out' || query.expired === '1')
    return <section className={styles.panel}><h1>Your session expired.</h1>
      <p>Your changes were not saved. Sign in again to continue.</p><a href={signIn}>Sign in</a></section>
  return <div className={styles.activation}>
    <aside className={styles.rail} aria-label="Merchant workspace">
      <a className={styles.railItem} href="/onboarding"><ActionIcon name="back"/>Back to setup</a>
      <form className={styles.signOut} action={signOutApplicant}><button><ActionIcon name="sign-out"/>Sign out</button></form>
    </aside>
    <section className={styles.panel}>
      {!draft ? <><h1>Presentation is temporarily unavailable.</h1><a href="/onboarding/presentation">Try again</a></>
        : draft.status !== 'assigned' ? <h1>{draft.status === 'name-required' ? 'Save your shop name first.' : 'Shop access is unavailable.'}</h1>
        : <>
          <p className={styles.eyebrow}>Private draft</p>
          <h1>Edit presentation</h1>
          <p>Shop name: <strong>{draft.name}</strong></p>
          <p>Introduce your shop to buyers. Saving here keeps your changes private.</p>
          <PresentationForm saved={query.saved === '1'} draft={draft} action={submitPresentation} icons={{ save:<ActionIcon name="save"/>, preview:<ActionIcon name="preview"/> }} />
          <a href="/onboarding/preview">Preview saved details</a>
        </>}
    </section>
  </div>
}
