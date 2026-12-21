import styles from './product-guide.module.css'

// What a merchant can share with the operator who maintains their products. Exact copy lives in docs/handoffs/C2-PRODUCT.md.
// The page sends nothing: no form, link, destination or promise, only text that is easy to select.
const requests: Record<string, string> = {
  PRODUCT_REQUIRED: 'Please prepare my first product. Product name: __. Variant: __. Price in USD: __. Available quantity: __.',
  REGION_NOT_PH_USD: 'Please check that my shop is set up for the Philippines with prices in USD.',
  DRAFT_ONLY: 'Please review my catalog. There are no published variants to check yet.',
  PRICE_MISSING_USD: 'Please add a base price in USD for my product variant.',
  SOURCE_NOT_DIRECT: 'Please verify which variants use my shop’s own inventory.',
  STOCK_UNMANAGED: 'Please turn on inventory tracking for my product variant.',
  STOCK_BACKORDER: 'Please turn off backorders for my product variant.',
  STOCK_NO_LOCATION: 'Please link a stock location to my shop’s sales channel.',
  STOCK_NONE: 'Please check the available quantity for my priced variant at a linked stock location.',
  SHIPPING_NONE_PH: 'Please set up a delivery option for the Philippines.',
  SHIPPING_PRICE_NOT_USD: 'Please add a price in USD for Philippine delivery.',
}

export default function ProductGuide({ reason }: { reason: string }) {
  // Own keys only, so a reason such as "constructor" can never reach the prototype.
  if (!Object.hasOwn(requests, reason)) return null
  return <div className={styles.guide}>
    <p className={styles.lead}>Share this text with your operator. This page does not send it.</p>
    <p className={styles.request}>{requests[reason]}</p>
  </div>
}
