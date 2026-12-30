import ActionIcon from '../../../components/action-icon'
import { notFound, redirect } from 'next/navigation'
import { signOutApplicant, submitQuote, withdrawQuote } from '../../actions'
import { quotePage } from '../../session'
import PendingButton from '../../../store/pending-button'
import QuoteStatus, { QuoteProblem } from './quote-status'
import { copy, quoteTitle } from './view'
import styles from '../../merchant.module.css'
import { signInFor } from '../../../(access)/sign-in/return-path'

export const dynamic = 'force-dynamic'
export const metadata = {title:quoteTitle,robots:{index:false,follow:false}}

// The page passes data and actions only. Query parameters select a notice or a retry record; they never grant access.
export default async function Quote({searchParams}:{searchParams:Promise<{attempt?:string;notice?:string}>}) {
  const {attempt,notice} = await searchParams
  const handle = typeof attempt === 'string' ? attempt : undefined
  const page = await quotePage(handle).catch(()=>({status:'service' as const}))
  if (page.status === 'disabled') notFound()
  if (page.status === 'signed-out') redirect(signInFor('/onboarding/quote'))
  const banner = notice === 'conflict' || notice === 'withdraw-conflict' ? notice : undefined
  const ready = page.status === 'ready' ? page : null
  const retry = ready?.retry
  return <div className={styles.activation}>
    <aside className={styles.rail} aria-label="Merchant workspace">
      <a href="/onboarding" className={styles.railItem}><ActionIcon name="back"/>{copy.back}</a>
      <form className={styles.signOut} action={signOutApplicant}><PendingButton pending="Signing out…" icon={<ActionIcon name="sign-out"/>}>Sign out</PendingButton></form>
    </aside>
    <section className={styles.panel}>
      {ready ? <QuoteStatus view={ready.view} retry={retry} notice={retry ? 'uncertain' : banner}
        submit={submitQuote.bind(null,retry ? handle : undefined)} withdraw={withdrawQuote} />
        : <QuoteProblem kind={page.status === 'expired' ? 'expired' : page.status === 'unavailable' ? 'unavailable' : 'service'} />}
    </section>
  </div>
}
