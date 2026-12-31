import Link from 'next/link'
import ProductGuide from '../product-guide'
import PublicationStatus from './publication-status'
import styles from './publish-review.module.css'

// C2-PUB-U. Server-rendered, no client code: every action is a form posting to a server action supplied by the page.
// Prop shapes follow docs/handoffs/C2-PUBLICATION.json; the types are local on purpose so this file builds alone.
export type Field = 'name' | 'tagline' | 'introduction' | 'preset'
export type Snapshot = { number: number; publishedAt: string; source: 'publish' | 'restore'; restoredFrom: number | null; name: string; tagline: string; introduction: string; preset: 'sage' }
export type Summary = { number: number; publishedAt: string; source: 'publish' | 'restore'; restoredFrom: number | null }
export type Overview = {
  version: 1; status: 'assigned'
  draft: { nameRevision: number; revision: number; name: string; tagline: string; introduction: string; preset: 'sage' }
  liveRevision: number; live: Snapshot | null; differs: Field[]; canPublish: boolean; canRestore: boolean; blockers: string[]; history: Summary[]
}
export type PublishRequest = { action: 'publish'; requestId: string; nameRevision: number; draftRevision: number; liveRevision: number }
export type RestoreRequest = { action: 'restore'; requestId: string; number: number; liveRevision: number }
export type Notice = 'published' | 'restored' | 'service' | 'conflict' | 'reused' | 'already-live' | 'not-ready' | 'expired' | 'historical'
export type PublishAction = (formData: FormData) => Promise<void>

// Contract v1: the only policy approval is the disposable runner's fixture, so a verified policy is always synthetic and says so.
export const syntheticPolicy = 'Synthetic policy approval for testing only.'

// One sentence per code in the contract vocabulary. No codes, contacts, dates or promises. The two informational
// sentences are the contract's wording, verbatim.
export const blockerText: Record<string, string> = {
  REGION_NOT_PH_USD: 'Selling to the Philippines with prices in USD is not set up yet.',
  PRODUCT_REQUIRED: 'There is no published product yet.',
  DRAFT_ONLY: 'Your products are still drafts.',
  PRICE_MISSING_USD: 'A product variant has no base price in USD.',
  SOURCE_NOT_DIRECT: 'A product variant does not use your shop’s own inventory.',
  STOCK_UNMANAGED: 'Inventory tracking is off for a product variant.',
  STOCK_BACKORDER: 'A product variant allows backorders.',
  STOCK_NO_LOCATION: 'No stock location is linked to your shop’s sales channel.',
  STOCK_NONE: 'A priced product variant has no available quantity.',
  SHIPPING_NONE_PH: 'There is no delivery option for the Philippines.',
  SHIPPING_PRICE_NOT_USD: 'Philippine delivery has no price in USD.',
  SHIPPING_UNVERIFIED: 'We can’t confirm delivery to the Philippines from the current shipping settings. Your operator needs to review them before you can publish.',
  POLICY_UNVERIFIED: 'Your shop policies haven’t been verified. Publication stays off until they’re approved.',
}

const fieldName: Record<Field, string> = { name: 'name', tagline: 'tagline', introduction: 'introduction', preset: 'style' }
const when = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
export function manila(iso: string) { return when.format(new Date(iso)) + ' (Manila time)' }
export function sameAsLive(live: Snapshot | null, shown: { name: string; tagline: string; introduction: string; preset: string }) {
  return !!live && live.name === shown.name && live.tagline === shown.tagline && live.introduction === shown.introduction && live.preset === shown.preset
}

export function Expired({back = '/onboarding/publish'}:{back?:string}) {
  return <section className={styles.review}><h1>Your session expired.</h1>
    <p>Nothing was published or restored. Sign in again to continue.</p><a className={styles.link} href={'/sign-in?' + new URLSearchParams({return:back})}>Sign in</a></section>
}

// A success notice is shown only when the fresh read agrees (the page checks the receipt; this checks the read again).
export function NoticeBanner({ notice, live, retry, scope }: { notice?: Notice; live: Snapshot | null; retry?: boolean; scope: 'publish' | 'restore' }) {
  if (!notice || notice === 'expired') return null
  const verb = scope === 'publish' ? 'publish' : 'restore'
  if (notice === 'published' || notice === 'restored') {
    if (!live || (notice === 'published') !== (live.source === 'publish')) return null
    return <PublicationStatus version={live.number} className={styles.success}>Version {live.number} is live.{live.restoredFrom ? ` It restores version ${live.restoredFrom}.` : ''}</PublicationStatus>
  }
  const message: Record<string, string> = {
    service: retry
      ? `We couldn’t confirm the result. Nothing here is shown as ${scope === 'publish' ? 'published' : 'restored'} until it is confirmed.`
      : `We couldn’t reach the shop service. Nothing was changed on this page. Try again in a moment.`,
    conflict: `This changed while you were reviewing it. The current details are below. Review them and confirm again to ${verb}.`,
    reused: 'That request was already used for different details. The current details are below. Review them and confirm again.',
    'already-live': scope === 'publish' ? 'This introduction is already live.' : 'This version is already live.',
    'not-ready': `You can’t ${verb} yet. What needs attention is listed below.`,
    historical: 'That change was saved earlier. A newer version is live now.',
  }
  if (!Object.hasOwn(message, notice)) return null
  return <p role={notice === 'historical' ? 'status' : 'alert'} className={notice === 'historical' ? styles.note : styles.error}>{message[notice]}</p>
}

export function Fields({ shown }: { shown: { name: string; tagline: string; introduction: string } }) {
  return <dl className={styles.text}>
    <dt>Shop name</dt><dd>{shown.name}</dd>
    <dt>Tagline</dt><dd className={styles.saved}>{shown.tagline || 'None'}</dd>
    <dt>Introduction</dt><dd className={styles.saved}>{shown.introduction || 'None'}</dd>
  </dl>
}

export function HiddenRequest({ request }: { request: PublishRequest | RestoreRequest }) {
  const entries = request.action === 'publish'
    ? [['action', 'publish'], ['requestId', request.requestId], ['nameRevision', request.nameRevision], ['draftRevision', request.draftRevision], ['liveRevision', request.liveRevision]]
    : [['action', 'restore'], ['requestId', request.requestId], ['number', request.number], ['liveRevision', request.liveRevision]]
  return <>{entries.map(([name, value]) => <input key={name} type="hidden" name={String(name)} value={String(value)} />)}</>
}

// One control that re-sends the original request unchanged. It never carries fresh revisions and never submits itself.
// Icons come from the server page; this folder's screens import nothing outside it.
export type ActionIcons = { refresh?: React.ReactNode; publish?: React.ReactNode; restore?: React.ReactNode }
export function CheckPrevious({ retry, action, icon }: { retry: PublishRequest | RestoreRequest; action: PublishAction; icon?: React.ReactNode }) {
  return <form action={action} className={styles.form}>
    <HiddenRequest request={retry} />
    <p>We couldn’t confirm whether your earlier request went through. If it did not, it may still take effect. Checking sends the same request again, so it cannot be applied twice.</p>
    <div className={styles.actions}><button type="submit" className={styles.secondary}>{icon}Check previous submission</button></div>
  </form>
}

export default function PublishReview({ view, requestId, action, notice, retry, icons }: {
  view: Overview; requestId: string; action: PublishAction; notice?: Notice; retry?: PublishRequest | RestoreRequest; icons?: ActionIcons
}) {
  if (notice === 'expired') return <Expired />
  const { draft, live, differs, blockers } = view
  const matches = !!live && differs.length === 0
  const ordinary = view.canPublish && !matches
  const publishRetry = retry?.action === 'publish' ? retry : undefined
  const firstGuide = blockers.find(code => code !== 'SHIPPING_UNVERIFIED' && code !== 'POLICY_UNVERIFIED' && Object.hasOwn(blockerText, code))
  const known = blockers.filter(code => Object.hasOwn(blockerText, code))
  return <section className={styles.review} aria-labelledby="publish-heading">
    <NoticeBanner notice={notice} live={live} retry={!!publishRetry} scope="publish" />
    <h1 id="publish-heading">Publish your shop introduction</h1>
    <p className={styles.lead}>Publishing can make the introduction below public at the top of the store. Your products, prices, stock and purchasing are managed separately and are not changed by publishing.</p>
    {!blockers.includes('POLICY_UNVERIFIED') && <p className={styles.note}>{syntheticPolicy}</p>}
    <p className={styles.state}>{live ? <>Live now: version {live.number}, published {manila(live.publishedAt)}.</> : <>Not published yet.</>}</p>
    <h2>What buyers would see</h2>
    <Fields shown={draft} />
    {live && (matches
      ? <p className={styles.note}>This presentation matches the live version.</p>
      : <p className={styles.note}>Changed since the live version: {differs.map(field => fieldName[field] ?? field).join(', ')}.</p>)}
    {live?.source === 'restore' && differs.length > 0 && <p className={styles.note}>Your saved draft is different from the live version. Publishing would replace the restored version.</p>}
    {known.length > 0 && <div className={styles.checks}>
      <h2>{view.canPublish ? 'What needs attention' : 'Before you can publish'}</h2>
      <ul>{known.map(code => <li key={code}>{blockerText[code]}</li>)}</ul>
      {firstGuide && <ProductGuide reason={firstGuide} />}
      {live && <p className={styles.note}>Your current live version stays visible while these are open.</p>}
    </div>}
    {publishRetry ? <CheckPrevious retry={publishRetry} action={action} icon={icons?.refresh} />
      : ordinary && <form action={action} className={styles.form}>
        <HiddenRequest request={{ action: 'publish', requestId, nameRevision: draft.nameRevision, draftRevision: draft.revision, liveRevision: view.liveRevision }} />
        <p id="publish-consequence">Publishing makes the name, tagline and introduction above public. You can restore an earlier version later.</p>
        <div className={styles.actions}><button type="submit" className={styles.primary} aria-describedby="publish-consequence">{icons?.publish}Publish to buyers</button></div>
      </form>}
    <nav className={styles.links} aria-label="Related pages">
      <Link className={styles.link} href="/onboarding/preview" prefetch={false}>Back to private preview</Link>
      {view.history.length > 0 && <Link className={styles.link} href="/onboarding/publish/versions" prefetch={false}>Previous versions</Link>}
      <Link className={styles.link} href="/onboarding" prefetch={false}>Back to setup</Link>
    </nav>
  </section>
}
