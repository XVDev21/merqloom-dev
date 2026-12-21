import { redirect } from 'next/navigation'
import { readPresentation } from '../../../(merchant)/session'
import PreviewCatalog from './preview-catalog'
import styles from '../../preview-shell.module.css'

// Proof flags are runtime-only. Never prerender a disabled result before reading the applicant session.
export const dynamic = 'force-dynamic'

export default async function Preview() {
  const view = await readPresentation(true).catch(()=>null)
  if (view?.status === 'signed-out') redirect('/sign-in')
  if (!view) return <section className={styles.notice}><h1>Preview is temporarily unavailable.</h1><a href="/onboarding/preview">Try again</a></section>
  if (view.status === 'expired') return <section className={styles.notice}><h1>Your session expired.</h1><a href="/sign-in">Sign in</a></section>
  if (view.status !== 'assigned' || !view.catalog) return <h1 className={styles.notice}>{view.status === 'name-required' ? 'Save your shop name first.' : 'Shop access is unavailable.'}</h1>
  return <>
    <div className={styles.notice}>
      <strong>Saved details</strong> · Unsaved edits are excluded. Nothing has been published from this preview. Buying is off in preview.
      <p>Your shop introduction is private.{view.catalog.eligibleProducts > 0 && ' Products shown here are already published and may be visible to buyers.'}</p>
    </div>
    <PreviewCatalog view={{...view,catalog:view.catalog}} />
  </>
}
