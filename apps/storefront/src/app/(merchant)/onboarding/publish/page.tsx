import ActionIcon from '../../../components/action-icon'
import { redirect } from 'next/navigation'
import { signOutApplicant, submitPublication } from '../../actions'
import { signInFor } from '../../../(access)/sign-in/return-path'
import { publicationPage } from '../../session'
import styles from '../../merchant.module.css'
import PublishReview from './publish-review'
import VersionDetail from './version-detail'
import VersionList from './version-list'

export const dynamic = 'force-dynamic'
export const metadata = {title:'Shop publication | Merqloom',robots:{index:false,follow:false}}

// All three routes use the same private boundary. Only a route adapter can
// select history or a numbered version. Query parameters never grant access.
export default async function Review({params,searchParams}:{
  params:Promise<{number?:string;history?:string}>
  searchParams:Promise<{attempt?:string;error?:string}>
}) {
  const {number,history} = await params
  const {attempt,error} = await searchParams
  const selected = number === undefined ? undefined : /^[1-9]\d{0,9}$/.test(number) ? Number(number) : NaN
  const handle = typeof attempt === 'string' ? attempt : undefined
  const page = await publicationPage(selected,handle).catch(()=>null)
  const signIn = signInFor('/onboarding/publish' + (number ? '/versions/' + number : history ? '/versions' : ''))
  if (page?.status === 'signed-out') redirect(signIn)
  if (page?.status === 'expired') return <section className={styles.panel}>
    <h1>Your session expired.</h1><a href={signIn}>Sign in</a>
  </section>
  const ready = page?.status === 'ready' && !error ? page : null
  const reason = page?.status === 'ready' ? error : page?.status
  const back = '/onboarding/publish'+(history || number ? '/versions' : '')
  const props = ready && {
    icons:{ refresh:<ActionIcon name="refresh"/>, publish:<ActionIcon name="publish"/>, restore:<ActionIcon name="restore"/> },
    view:ready.view, notice:ready.notice, retry:ready.retry, requestId:ready.intent.requestId,
    action:submitPublication.bind(null,ready.seal,ready.retry ? handle : undefined),
  }
  return <div className={styles.activation}>
    <aside className={styles.rail} aria-label="Merchant workspace">
      <a href="/onboarding" className={styles.railItem}><ActionIcon name="back"/>Back to setup</a>
      <form className={styles.signOut} action={signOutApplicant}><button><ActionIcon name="sign-out"/>Sign out</button></form>
    </aside>
    <section className={styles.panel}>
      {!props ? <>
        <h1>{reason === 'missing' ? 'Version not found.' : reason === 'name-required' ? 'Save your shop name first.'
          : reason === 'invalid' ? 'Review your submission again.'
          : reason === 'waiting' || reason === 'unavailable' || reason === 'disabled' ? 'Shop access is unavailable.'
          : 'Publication is temporarily unavailable.'}</h1>
        <a href={back}>Try again</a>
      </> : history ? <VersionList view={props.view} />
        : ready?.snapshot ? <VersionDetail {...props} snapshot={ready.snapshot} />
        : <PublishReview {...props} />}
    </section>
  </div>
}
