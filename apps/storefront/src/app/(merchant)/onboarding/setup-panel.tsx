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

// Who acts on a blocked check, what they read, and where the merchant can go. Internal codes are never shown.
type Guidance = { who: 'merchant' | 'operator' | 'none'; text: string; action?: { label: string; path: 'name' | 'products' | 'inventory' } }
const products = { label: 'Open Products', path: 'products' } as const
const inventory = { label: 'Open Inventory', path: 'inventory' } as const
const region: Guidance = { who: 'operator', text: 'Ask your operator to check that this shop sells to the Philippines in USD.' }

function guidance(step: SetupStep): Guidance {
  switch (step.reason) {
    case 'NAME_REQUIRED': return { who: 'merchant', text: 'Name your shop. The name stays private.', action: { label: 'Name your shop', path: 'name' } }
    case 'REGION_NOT_PH_USD': return step.id === 'region' ? region : { who: 'none', text: 'Waits for the selling region.' }
    case 'PRODUCT_REQUIRED': return step.id === 'product'
      ? { who: 'merchant', text: 'Create your first product. A draft counts.', action: products }
      : { who: 'none', text: 'Waits for a product.' }
    case 'DRAFT_ONLY': return { who: 'none', text: 'There are no published variants to check for a USD price. Publishing a product can make it visible to buyers.' }
    case 'PRICE_MISSING_USD': return { who: 'merchant', text: 'Review the variant’s USD price. A price in another currency does not count.', action: products }
    case 'PRICE_REQUIRED': return { who: 'none', text: 'Waits for a USD price.' }
    case 'SOURCE_NOT_DIRECT': return { who: 'operator', text: 'Ask your operator to check where this product’s stock comes from. Supplier stock cannot be listed as your own.' }
    case 'STOCK_UNMANAGED': return { who: 'merchant', text: 'Turn on inventory tracking for the variant you priced in USD.', action: products }
    case 'STOCK_BACKORDER': return { who: 'merchant', text: 'Turn off backorder for the variant you priced in USD.', action: products }
    case 'STOCK_NO_LOCATION': return { who: 'operator', text: 'Ask your operator to link a stock location to this shop.' }
    case 'STOCK_NONE': return { who: 'merchant', text: 'Add a stock level, or replenish the variant you priced in USD, at a location linked to this shop.', action: inventory }
    case 'STOCK_REQUIRED': return { who: 'none', text: 'Waits for stock.' }
    case 'SHIPPING_NONE_PH': return { who: 'operator', text: 'Ask your operator to set up delivery to the Philippines for this product.' }
    case 'SHIPPING_PRICE_NOT_USD': return { who: 'operator', text: 'Ask your operator to add a USD price to the delivery option.' }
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

// The earliest task the merchant can do; otherwise the draft explanation, the first operator dependency, or nothing.
function nextStep(view: Assigned): { title: string; text: string; action?: Guidance['action'] } {
  const open = view.steps.filter(step => step.state !== 'done').map(step => ({ step, ...guidance(step) }))
  const task = open.find(item => item.who === 'merchant')
  if (task) return { title: titles[task.step.id], text: task.text, action: task.action }
  const draft = open.find(item => item.step.reason === 'DRAFT_ONLY')
  if (draft) return { title: 'Nothing to do yet', text: draft.text }
  const operator = open.find(item => item.who === 'operator')
  if (operator) return { title: titles[operator.step.id], text: operator.text }
  return { title: 'All caught up', text: 'No shop tasks for you right now. Publication is unavailable.' }
}

export default function SetupPanel({ view, adminOrigin, presentation }: { presentation?:boolean; view: Assigned; adminOrigin: string | null }) {
  const next = nextStep(view)
  const action = (target: NonNullable<Guidance['action']>) => {
    if (target.path === 'name') return <Link className={styles.action} href="/onboarding?edit=1" prefetch={false}>{target.label}</Link>
    if (!adminOrigin) return <p role="status" className={styles.note}>Your operator needs to configure access to Admin before you can open it here.</p>
    return <>
      <a className={styles.action} href={new URL('/app/' + target.path, adminOrigin).href}>{target.label} <span aria-hidden="true">↗</span></a>
      <p className={styles.note}>Opens in Admin and needs your own Admin sign-in. Publishing a product there may show it to buyers.</p>
    </>
  }
  const row = (step: SetupStep) => {
    const item = guidance(step)
    if (presentation && step.id === 'preview') return <li key={step.id} className={styles.row}>
      <div className={styles.rowHead}><h3>Private preview</h3></div>
      <p>Try a tagline and introduction before showing your shop to buyers.</p>
      <a href="/onboarding/presentation">Edit presentation</a>
    </li>
    return <li key={step.id} className={styles.row} data-state={step.state}>
      <div className={styles.rowHead}><h3>{titles[step.id]}</h3><span className={styles.status}>{status(step, item.who)}</span></div>
      <p>{item.text}</p>
    </li>
  }
  const open = view.steps.filter(step => step.state !== 'done')
  const complete = view.steps.filter(step => step.state === 'done')
  const { drafts, published, eligibleVariants } = view.counts

  return <div className={styles.setup}>
    <section className={styles.next} aria-labelledby="setup-next">
      <h2 id="setup-next">Next step: {next.title}</h2>
      <p>{next.text}</p>
      {next.action && action(next.action)}
    </section>
    <section aria-labelledby="setup-checks">
      <h2 id="setup-checks">Shop checks</h2>
      <p className={styles.note}>These checks do not publish your shop or confirm that buyers can purchase.</p>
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
    <form action="/onboarding" className={styles.refresh}><PendingButton pending="Checking…">Refresh checks</PendingButton></form>
  </div>
}
