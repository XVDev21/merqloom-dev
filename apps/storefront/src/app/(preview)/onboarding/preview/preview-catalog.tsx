import { previewMoney } from './preview-money'
import styles from './preview.module.css'

// Structural copy of the contract's assigned preview body. The strict decoder stays with the integration route.
export type PreviewView = {
  name: string
  tagline: string
  introduction: string
  catalog: {
    eligibleProducts: number
    eligibleVariants: number
    shown: number
    firstStep: 'region' | 'product' | 'price' | 'stock' | null
    reason: string | null
    products: { title: string; total: number; shown: number; variants: { title: string; currency: 'usd'; amount: number; available: boolean }[] }[]
  }
}

// A valid preview with nothing to show: the one unmet prerequisite, in operator wording. Never an instruction to publish, an
// internal code, a link or a request template (the request lives in the setup page, which Back to setup opens).
const explanations: Record<string, string> = {
  REGION_NOT_PH_USD: 'This shop’s Philippine USD setup is not ready. Your operator checks it.',
  PRODUCT_REQUIRED: 'No product has been added to this shop yet. Your operator adds products.',
  DRAFT_ONLY: 'There are no published variants to check yet.',
  PRICE_MISSING_USD: 'A product variant needs a base price in USD before it can appear here.',
  PRICE_REQUIRED: 'Waiting for a USD price. Stock is checked after that.',
  SOURCE_NOT_DIRECT: 'A variant’s inventory is not verified as this shop’s own yet.',
  STOCK_UNMANAGED: 'A priced variant is not tracking inventory yet.',
  STOCK_BACKORDER: 'A priced variant still allows backorders. Preview needs tracked stock without them.',
  STOCK_NO_LOCATION: 'No stock location is linked to this shop’s sales channel yet.',
  STOCK_NONE: 'A priced variant has no available quantity at a linked stock location yet.',
  STOCK_REQUIRED: 'Waiting for the earlier checks to finish.',
}
// Reasons whose setup step carries a request for the operator; the waiting reasons and the fallback do not.
const hasRequest = new Set(['REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'DRAFT_ONLY', 'PRICE_MISSING_USD', 'SOURCE_NOT_DIRECT',
  'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE'])

function guidance(reason: string | null) {
  if (reason === null || !Object.hasOwn(explanations, reason)) return 'No product with a USD price and stock is ready to show yet.'
  return explanations[reason] + (hasRequest.has(reason) ? ' Back to setup has a request you can share with your operator.' : '')
}

export default function PreviewCatalog({ view }: { view: PreviewView }) {
  const { catalog } = view
  const paragraphs = view.introduction.split(/\n\s*\n/).map(part => part.trim()).filter(Boolean)
  return <div className={styles.preview}>
    <header className={styles.hero}>
      <h1>{view.name}</h1>
      {view.tagline && <p className={styles.tagline}>{view.tagline}</p>}
      {paragraphs.length > 0 && <div className={styles.intro}>{paragraphs.map((part, index) => <p key={index}>{part}</p>)}</div>}
    </header>
    <section aria-labelledby="preview-products">
      <h2 id="preview-products">Products</h2>
      <p className={styles.note}>Buying is off in preview. Prices are shown in USD.</p>
      {catalog.products.length === 0
        ? <div className={styles.empty}><h3>Nothing to preview yet</h3><p>{guidance(catalog.reason)}</p></div>
        : <>
          {catalog.eligibleProducts > catalog.shown && <p className={styles.note}>Showing {catalog.shown} of {catalog.eligibleProducts} products.</p>}
          <ul className={styles.grid}>{catalog.products.map((product, index) => <li key={index} className={styles.card}>
            <div className={styles.placeholder} aria-hidden="true" />
            <h3>{product.title}</h3>
            {product.total > product.shown && <p className={styles.note}>Showing {product.shown} of {product.total} options.</p>}
            <ul className={styles.variants}>{product.variants.map((variant, at) => <li key={at}>
              <span>{variant.title}</span>
              <span className={styles.price}>{previewMoney(variant.amount)}</span>
              <span className={styles.stock}>{variant.available ? 'Available' : 'Out of stock'}</span>
            </li>)}</ul>
          </li>)}</ul>
        </>}
    </section>
  </div>
}
