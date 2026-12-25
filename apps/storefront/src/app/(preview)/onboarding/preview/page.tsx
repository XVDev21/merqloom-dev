import { redirect } from 'next/navigation'
import { readPresentation, publicationStatus } from '../../../(merchant)/session'
import PreviewCatalog from './preview-catalog'
import styles from '../../preview-shell.module.css'
import { signInFor } from '../../../(merchant)/sign-in/return-path'

const signIn = signInFor('/onboarding/preview')

// Proof flags are runtime-only. Never prerender a disabled result before reading the applicant session.
export const dynamic = 'force-dynamic'

export default async function Preview() {
  const view = await readPresentation(true).catch(()=>null)
  if (view?.status === 'signed-out') redirect(signIn)
  if (!view) return <section className={styles.notice}><h1>Preview is temporarily unavailable.</h1><a href="/onboarding/preview">Try again</a></section>
  if (view.status === 'expired') return <section className={styles.notice}><h1>Your session expired.</h1><a href={signIn}>Sign in</a></section>
  if (view.status !== 'assigned' || !view.catalog) return <h1 className={styles.notice}>{view.status === 'name-required' ? 'Save your shop name first.' : 'Shop access is unavailable.'}</h1>
  const publication = process.env.MERQLOOM_C2_PUBLICATION_PROOF === 'yes'
    ? await publicationStatus(view).catch(()=>null) : undefined
  if (publication === null) return <section className={styles.notice}>
    <h1>Preview is temporarily unavailable.</h1><a href="/onboarding/preview">Try again</a></section>
  if (publication?.status === 'signed-out') redirect(signIn)
  if (publication && publication.status !== 'ready') return <h1 className={styles.notice}>
    {publication.status === 'expired' ? 'Your session expired.' : 'Shop access is unavailable.'}</h1>
  return <>
    <div className={styles.notice}>
      <strong>Saved details</strong> · Unsaved edits are excluded. Nothing has been published from this preview. Buying is off in preview.
      {publication && <p>{publication.text} <a href="/onboarding/publish">Review publication</a></p>}
      <p>{publication ? 'Only a live version is visible to buyers.' : 'Your shop introduction is private.'}{view.catalog.eligibleProducts > 0 && ' Products shown here are already published and may be visible to buyers.'}</p>
    </div>
    <PreviewCatalog view={{...view,catalog:view.catalog}} />
  </>
}
