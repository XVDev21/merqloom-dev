import ActionIcon from '../../components/action-icon'
import ProductGuide from './product-guide'
import Link from 'next/link'
import PendingButton from '../../store/pending-button'
import type { SetupStep, SetupStepId, SetupView } from './setup-view'
import styles from './setup-panel.module.css'

type Assigned = Extract<SetupView, { status: 'assigned' }>

const titles: Record<SetupStepId, string> = {
  identity: 'Shop name', region: 'Selling region', product: 'Products', price: 'USD price', stock: 'Stock',
  shipping: 'Delivery settings', policy: 'Policies', preview: 'Preview', publish: 'Publishing',
}
const done: Record<SetupStepId, string> = {
  identity: 'Your private shop name is saved.',
  region: 'The shop sells to the Philippines in USD.',
  product: 'A product is saved in this shop.',
  price: 'A published variant has a USD price.',
  stock: 'A priced variant has stock at a location linked to this shop.',
  shipping: 'Delivery settings found.',
  policy: '', preview: '', publish: '',
}

type Guidance = { who: 'merchant' | 'operator' | 'none'; text: string }
const operator = (text: string): Guidance => ({ who: 'operator', text })

function guidance(step: SetupStep): Guidance {
  switch (step.reason) {
    case 'NAME_REQUIRED': return { who: 'merchant', text: 'Save your shop name to continue setup.' }
    case 'REGION_NOT_PH_USD': return step.id === 'region'
      ? operator('This shop needs a selling region for the Philippines in USD.')
      : { who: 'none', text: 'Waits for the selling region.' }
    case 'PRODUCT_REQUIRED': return step.id === 'product'
      ? operator('Your operator adds products to this shop. Share the details below with them, then refresh your checks.')
      : { who: 'none', text: 'Waits for a product.' }
    case 'DRAFT_ONLY': return operator('There are no published variants to check for a USD price.')
    case 'PRICE_MISSING_USD': return operator('No published variant has a base USD price for this region.')
    case 'PRICE_REQUIRED': return { who: 'none', text: 'Waits for a USD price.' }
    case 'SOURCE_NOT_DIRECT': return operator('We could not verify that the stock comes from your own inventory.')
    case 'STOCK_UNMANAGED': return operator('The priced variant needs inventory tracking.')
    case 'STOCK_BACKORDER': return operator('The priced variant allows backorders.')
    case 'STOCK_NO_LOCATION': return operator('No stock location is linked to this shop’s sales channel.')
    case 'STOCK_NONE': return operator('The priced variant has no available stock at a linked location.')
    case 'STOCK_REQUIRED': return { who: 'none', text: 'Waits for stock.' }
    case 'SHIPPING_NONE_PH': return operator('No delivery option was found for the Philippines.')
    case 'SHIPPING_PRICE_NOT_USD': return operator('The Philippine delivery option has no USD delivery price.')
    case 'SHIPPING_UNVERIFIED': return { who: 'none', text: 'We cannot confirm delivery from these settings yet.' }
    case 'POLICY_UNVERIFIED': return { who: 'none', text: 'There is no approved policy text to check yet.' }
    case 'PREVIEW_UNAVAILABLE': return { who: 'none', text: 'Private preview is not available yet.' }
    case 'PUBLISH_UNAVAILABLE': return { who: 'none', text: 'Publishing from here is not available.' }
    default: return { who: 'none', text: done[step.id] }
  }
}

const status = (step: SetupStep, who: Guidance['who']) =>
  step.state === 'done' ? 'Done'
    : step.state === 'unknown' ? 'Not verified'
      : step.state === 'unavailable' ? 'Not available'
        : who === 'merchant' ? 'Your task' : who === 'operator' ? 'Needs your operator' : 'Waiting'

type Bucket = 'done' | 'you' | 'operator' | 'waiting' | 'unverified' | 'unavailable'
const bucketOf = (step: SetupStep): Bucket => {
  if (step.state === 'done') return 'done'
  if (step.state === 'unknown') return 'unverified'
  if (step.state === 'unavailable') return 'unavailable'
  const who = guidance(step).who
  return who === 'merchant' ? 'you' : who === 'operator' ? 'operator' : 'waiting'
}
const phrases: [Bucket, string][] = [
  ['done', 'done'], ['you', 'for you'], ['operator', 'for your operator'], ['waiting', 'waiting'], ['unverified', 'not verified'], ['unavailable', 'not available'],
]
// One tally of the checks, each counted once, in the words the rows already use. No percentage: three checks can never complete in v1.
export function summarize(steps: SetupStep[], suffix = '') {
  const counts = new Map<Bucket, number>()
  for (const step of steps) counts.set(bucketOf(step), (counts.get(bucketOf(step)) ?? 0) + 1)
  const parts = phrases.filter(([key]) => counts.has(key)).map(([key, text]) => `${counts.get(key)} ${text}`)
  return `${steps.length} ${steps.length === 1 ? 'check' : 'checks'}${suffix}: ${parts.join(', ')}.`
}

// The decoder enforces prerequisite order. Waiting rows never create a second request.
function nextStep(view: Assigned, publication?: string) {
  for (const step of view.steps) {
    const item = guidance(step)
    if (item.who === 'merchant') return { title: titles[step.id], text: item.text, name: true, owner: 'You' }
    if (item.who === 'operator') return { title: titles[step.id], text: item.text, reason: step.reason, owner: 'Your operator' }
  }
  // Nothing is due from the merchant. That is not "ready" or "live": the sentence repeats the publication state already read for this page,
  // or says plainly that publishing is not available from here.
  return { title: 'Nothing due from you', text: `No shop tasks for you right now. ${publication ?? 'Publishing from here is not available.'}` }
}

export default function SetupPanel({ view, presentation, publication }: { publication?: string; presentation?: boolean; view: Assigned }) {
  const next = nextStep(view, publication)
  const row = (step: SetupStep) => {
    const item = guidance(step)
    if (publication && step.id === 'publish') return <li key={step.id} className={styles.row}>
      <div className={styles.rowHead}><h3>Publishing</h3></div>
      <p>{publication}</p>
      <a href="/onboarding/publish">Review publication</a>
    </li>
    if (presentation && step.id === 'preview') return <li key={step.id} className={styles.row}>
      <div className={styles.rowHead}><h3>Private preview</h3></div>
      <p>Try a tagline and introduction before showing your shop to buyers.</p>
      <a href="/onboarding/presentation">Edit presentation</a>
    </li>
    return <li key={step.id} className={styles.row} data-state={step.state}>
      <div className={styles.rowHead}><h3>{titles[step.id]}</h3><span className={styles.status}>{status(step, item.who)}</span></div>
      <p>{step.id === 'product' && step.reason === 'PRODUCT_REQUIRED' ? 'No product has been added yet.' : item.text}</p>
    </li>
  }
  const open = view.steps.filter(step => step.state !== 'done')
  const complete = view.steps.filter(step => step.state === 'done')
  const { drafts, published, eligibleVariants } = view.counts
  // A preview or publishing row that shows its own content carries no status, so it is left out of the tally.
  const withStatus = view.steps.filter(step => !(publication && step.id === 'publish') && !(presentation && step.id === 'preview'))
  const tally = summarize(withStatus, withStatus.length < view.steps.length ? ' with a status' : '')

  return <div className={styles.setup}>
    <section className={styles.next} aria-labelledby="setup-next">
      <h2 id="setup-next">Next step: {next.title}</h2>
      {next.owner && <p className={styles.owner}>Owner: <strong>{next.owner}</strong></p>}
      <p>{next.text}</p>
      {next.name && <Link className={styles.action} href="/onboarding?edit=1" prefetch={false}><ActionIcon name="edit"/>Name your shop</Link>}
      {next.reason && <>
        <h3>Ask your operator</h3>
        <ProductGuide reason={next.reason} />
      </>}
    </section>
    <section aria-labelledby="setup-checks">
      <h2 id="setup-checks">Shop checks</h2>
      <p className={styles.note}>These checks do not publish your shop or confirm that buyers can purchase.</p>
      <p className={styles.tally}>{tally}</p>
      <dl className={styles.counts}>
        <div><dt>Draft products</dt><dd>{drafts}</dd></div>
        <div><dt>Published products</dt><dd>{published}</dd></div>
        <div><dt>Variants priced and in stock</dt><dd>{eligibleVariants}</dd></div>
      </dl>
      <ol className={styles.list}>{open.map(row)}</ol>
      {complete.length > 0 && <details className={styles.complete}>
        <summary>Completed checks ({complete.length})</summary>
        <ol className={styles.list}>{complete.map(row)}</ol>
      </details>}
    </section>
    <form action="/onboarding" className={styles.refresh}><PendingButton pending="Checking…" icon={<ActionIcon name="refresh"/>}>Refresh checks</PendingButton></form>
  </div>
}
