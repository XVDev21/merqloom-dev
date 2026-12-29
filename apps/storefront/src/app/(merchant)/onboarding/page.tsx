import ActionIcon from '../../components/action-icon'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { readActivation, setupProofEnabled, readPresentation, presentationEnabled, publicationStatus, quoteSummaryView } from '../session'
import { signOutApplicant } from '../actions'
import { signInFor } from '../../(access)/sign-in/return-path'
import PendingButton from '../../store/pending-button'
import SetupPanel from './setup-panel'
import ShopNameForm from './name-form'
import { QuoteCard } from './quote/quote-status'
import styles from '../merchant.module.css'

export const metadata = {title:'Merchant workspace | Merqloom',robots:{index:false,follow:false}}

function Refresh({children}:{children:React.ReactNode}) {
  return <form action="/onboarding"><PendingButton pending="Checking…" icon={<ActionIcon name="refresh"/>}>{children}</PendingButton></form>
}

export default async function Onboarding({searchParams}:{searchParams:Promise<{error?:string;edit?:string}>}) {
  const query = await searchParams
  const editing = query.edit === '1'
  const signIn = signInFor(editing ? '/onboarding?edit=1' : '/onboarding')
  let activation:Awaited<ReturnType<typeof readActivation>> | {status:'access-lost'} | undefined = await readActivation(editing ? 'edit' : 'overview').catch(()=>undefined)
  if (activation?.status === 'signed-out') redirect(signIn)
  let publication: string | undefined
  let presentation = false
  if (!editing && activation?.status === 'assigned' && activation.name && presentationEnabled()) {
    const result = await readPresentation(false,activation).catch(()=>null)
    presentation = result?.status === 'assigned'
    if (result?.status === 'signed-out') redirect(signIn)
    if (result?.status === 'assigned' && process.env.MERQLOOM_C2_PUBLICATION_PROOF === 'yes') {
      const status = await publicationStatus(result).catch(()=>null)
      if (!status) activation = {status:'setup-failed'}
      else if (status.status === 'signed-out') redirect(signIn)
      else if (status.status === 'ready') publication = status.text
      else activation = {status:status.status === 'expired' ? 'expired' : 'access-lost'}
    }
    if (!result && process.env.MERQLOOM_C2_PUBLICATION_PROOF === 'yes') activation = {status:'setup-failed'}
    if (result && !presentation) activation = {status:result.status === 'expired' ? 'expired' : 'access-lost'}
  }
  const shop = activation?.status === 'assigned' ? activation : null
  const hasOverview = !!shop && (!!shop.name || setupProofEnabled())
  const showWorkspace = hasOverview && !editing
  const signedIn = activation && 'email' in activation
  const setupFailed = activation?.status === 'setup-failed'
  const showRail = activation?.status === 'access-lost' || signedIn || setupFailed || activation === undefined
  // C3: every signed-in applicant, waiting or assigned, sees the quote card. A failed read leaves setup untouched.
  const quote = !editing && (activation?.status === 'waiting' || shop) ? await quoteSummaryView().catch(()=>null) : null
  const quoteCard = quote && <QuoteCard view={quote} />

  return <div className={styles.activation}>
    {showRail && <aside className={styles.rail} aria-label="Merchant workspace">
      <p className={styles.railLabel}>Workspace</p>
      {hasOverview && editing
        ? <Link className={styles.railItem} href="/onboarding" prefetch={false}><ActionIcon name="features"/>Overview</Link>
        : <span className={styles.railItem} aria-current="page"><ActionIcon name={showWorkspace ? 'features' : 'setup'}/>{showWorkspace ? 'Overview' : 'Shop setup'}</span>}
      <form action={signOutApplicant} className={styles.signOut}><PendingButton pending="Signing out…" icon={<ActionIcon name="sign-out"/>}>Sign out</PendingButton></form>
    </aside>}
    <section className={styles.panel} aria-labelledby="activation-title">
      <p className={styles.eyebrow}>{showWorkspace ? 'Merchant workspace' : shop ? 'Shop setup' : 'Store assignment'}</p>
      {query.error === 'logout' && <p role="alert">Sign-out could not be completed. Try again.</p>}
      {activation === undefined || setupFailed ? <>
        <h1 id="activation-title">Setup is temporarily unavailable.</h1>
        <p>Check again to resume your progress.</p>
        <Refresh>Try again</Refresh>
        {setupFailed && <Link href="/onboarding?edit=1" prefetch={false}>Edit shop name</Link>}
      </> : activation.status === 'expired' ? <>
        <h1 id="activation-title">Your session expired.</h1>
        <p>Sign in again to pick up where you left off.</p>
        <Link className={styles.primary} href={signIn}><ActionIcon name="sign-in"/>Sign in</Link>
      </> : shop ? showWorkspace ? <>
        <h1 id="activation-title">{shop.name ?? 'Set up your shop'}</h1>
        {shop.setup ? <SetupPanel publication={publication} presentation={presentation} view={shop.setup} /> : <>
          <p>Your shop name is saved. Your operator manages products, prices and stock for this shop.</p>
        </>}
        <div className={styles.details}>
          <strong>Shop details</strong>
          <span>Assigned store <strong>{shop.storeName}</strong></span>
          {shop.name && <Link href="/onboarding?edit=1" prefetch={false}>Edit shop name</Link>}
          <span>Your operator manages your products with a separate operator sign-in.</span>
        </div>
        {quoteCard}
      </> : <>
        <h1 id="activation-title">{shop.name ? 'Edit your shop name.' : 'Name your shop.'}</h1>
        <p>Choose the name you’ll see in your workspace. Save it to continue to product management.</p>
        <p className={styles.assigned}>Assigned store <strong>{shop.storeName}</strong></p>
        <ShopNameForm name={shop.name} revision={shop.revision} editing={editing && setupProofEnabled()} />
        {quoteCard}
      </> : <>
        <h1 id="activation-title">{activation.status === 'waiting' ? 'Your account is ready.' : 'Shop access is unavailable.'}</h1>
        <p>{activation.status === 'waiting'
          ? 'An operator will assign your shop. You can leave and sign in again with this merchant account to check your progress.'
          : 'Contact your operator to confirm your assignment, then check again.'}</p>
        {'email' in activation && <div className={styles.details}>
          <strong>{activation.status === 'waiting' ? 'Awaiting assignment' : 'Assignment unavailable'}</strong>
          <span>Signed in as {activation.email}</span>
        </div>}
        <Refresh>Check assignment</Refresh>
        {activation.status === 'waiting' && quoteCard}
      </>}
    </section>
  </div>
}
