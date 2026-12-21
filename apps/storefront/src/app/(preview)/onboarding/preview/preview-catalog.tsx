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

// Guidance for a catalog with nothing to show. Never a publish instruction, never an internal code.
function guidance(reason: string | null) {
  switch (reason) {
    case 'REGION_NOT_PH_USD': return 'This shop’s Philippine USD setup needs operator help. Ask the operator to check the region; nothing for you to change here.'
    case 'PRODUCT_REQUIRED': return 'Add a product in Products, with a variant, to see it here.'
    case 'DRAFT_ONLY': return 'There are no published variants to check for a USD price. Publishing a product can make it visible to buyers.'
    case 'PRICE_MISSING_USD': return 'Add a USD price to a variant in Products so it can appear here.'
    case 'PRICE_REQUIRED': return 'Finish the USD price first; stock is checked after that.'
    case 'SOURCE_NOT_DIRECT': return 'The product’s source needs operator help. Ask the operator to check it; nothing for you to change here.'
    case 'STOCK_UNMANAGED': case 'STOCK_BACKORDER': return 'Review inventory tracking and backorder settings on the variant in Products. Preview needs tracked stock with no backorders.'
    case 'STOCK_NO_LOCATION': return 'The stock location link needs operator help. Ask the operator to link a location to this shop.'
    case 'STOCK_NONE': return 'Add stock for the variant you priced in USD, in Inventory.'
    case 'STOCK_REQUIRED': return 'Finish the stock check first.'
    default: return 'Add a product with a USD price and stock to see it here.'
  }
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
