import { redirect } from 'next/navigation'
import { readPresentation } from '../../session'
import { signOutApplicant, submitPresentation } from '../../actions'
import PresentationForm from './presentation-form'
import styles from '../../merchant.module.css'

export const metadata = {title:'Edit presentation | Merqloom',robots:{index:false,follow:false}}

export default async function Editor({searchParams}:{searchParams:Promise<{saved?:string;expired?:string}>}) {
  const query = await searchParams
  const draft = await readPresentation(false).catch(()=>null)
  if (draft?.status === 'signed-out' && !query.expired) redirect('/sign-in')
  if (draft?.status === 'expired' || draft?.status === 'signed-out' || query.expired === '1')
    return <section className={styles.panel}><h1>Your session expired.</h1>
      <p>Your changes were not saved. Sign in again to continue.</p><a href="/sign-in">Sign in</a></section>
  return <div className={styles.activation}>
    <aside className={styles.rail} aria-label="Merchant workspace">
      <a className={styles.railItem} href="/onboarding">Back to setup</a>
      <form className={styles.signOut} action={signOutApplicant}><button>Sign out</button></form>
    </aside>
    <section className={styles.panel}>
      {!draft ? <><h1>Presentation is temporarily unavailable.</h1><a href="/onboarding/presentation">Try again</a></>
        : draft.status !== 'assigned' ? <h1>{draft.status === 'name-required' ? 'Save your shop name first.' : 'Shop access is unavailable.'}</h1>
        : <>
          <p className={styles.eyebrow}>Private draft</p>
          <h1>Edit presentation</h1>
          <p>Shop name: <strong>{draft.name}</strong></p>
          <p>Introduce your shop to buyers. Saving here keeps your changes private.</p>
          {query.saved === '1' && <p role="status">Presentation saved.</p>}
          <PresentationForm draft={draft} action={submitPresentation} />
          <a href="/onboarding/preview">Preview saved details</a>
        </>}
    </section>
  </div>
}
