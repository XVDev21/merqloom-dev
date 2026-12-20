// SetupView v1 decoder (docs/handoffs/C2-SETUP.md). Pure: anything outside the contract decodes to null.

const ids = ['identity', 'region', 'product', 'price', 'stock', 'shipping', 'policy', 'preview', 'publish'] as const
export type SetupStepId = (typeof ids)[number]
export type SetupState = 'done' | 'blocked' | 'unknown' | 'unavailable'

const blocked = (...reasons: string[]) => Object.fromEntries(reasons.map(reason => [reason, 'blocked'] as const))
// The reasons each step may carry, and the state that goes with each.
const allowed: Record<SetupStepId, Record<string, SetupState>> = {
  identity: blocked('NAME_REQUIRED'),
  region: blocked('REGION_NOT_PH_USD'),
  product: blocked('PRODUCT_REQUIRED'),
  price: blocked('REGION_NOT_PH_USD', 'PRODUCT_REQUIRED', 'DRAFT_ONLY', 'PRICE_MISSING_USD'),
  stock: blocked('PRICE_REQUIRED', 'SOURCE_NOT_DIRECT', 'STOCK_UNMANAGED', 'STOCK_BACKORDER', 'STOCK_NO_LOCATION', 'STOCK_NONE'),
  shipping: { ...blocked('STOCK_REQUIRED', 'SHIPPING_NONE_PH', 'SHIPPING_PRICE_NOT_USD'), SHIPPING_UNVERIFIED: 'unknown' },
  policy: { POLICY_UNVERIFIED: 'unknown' },
  preview: { PREVIEW_UNAVAILABLE: 'unavailable' },
  publish: { PUBLISH_UNAVAILABLE: 'unavailable' },
}
// Nothing in v1 can complete these.
const neverDone: SetupStepId[] = ['policy', 'preview', 'publish']

export type SetupStep = { id: SetupStepId; state: SetupState; reason: string | null }
export type SetupView =
  | { version: 1; status: 'waiting' | 'unavailable' }
  | {
    version: 1; status: 'assigned'; revision: number; publishedRevision: null; visibility: 'unknown'; canPublish: false
    counts: { drafts: number; published: number; eligibleVariants: number }
    steps: SetupStep[]
  }

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key))
}
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0

function step(value: unknown, id: SetupStepId) {
  if (!record(value, ['id', 'state', 'reason']) || value.id !== id) return false
  if (value.state === 'done') return value.reason === null && !neverDone.includes(id)
  const reason = value.reason
  return typeof reason === 'string' && Object.hasOwn(allowed[id], reason) && allowed[id][reason] === value.state
}

// The contract's consistency rules: a later check never succeeds over an incomplete prerequisite.
function consistent(steps: SetupStep[], counts: { drafts: number; published: number; eligibleVariants: number }) {
  const [, region, product, price, stock, shipping] = steps
  const done = (item: SetupStep) => item.state === 'done'
  if (done(product) !== (counts.drafts + counts.published > 0)) return false
  if (done(stock) !== (counts.eligibleVariants > 0)) return false
  if (done(price)) {
    if (!done(region) || !done(product) || counts.published === 0) return false
  } else if (!done(region)) {
    if (price.reason !== 'REGION_NOT_PH_USD') return false
  } else if (!done(product)) {
    if (price.reason !== 'PRODUCT_REQUIRED') return false
  // Counts are products and DRAFT_ONLY is about variants, so a published product can still have no published variant.
  } else if (price.reason !== 'DRAFT_ONLY' && !(price.reason === 'PRICE_MISSING_USD' && counts.published > 0)) return false
  if (done(stock) && !done(price)) return false
  if (!done(price) !== (stock.reason === 'PRICE_REQUIRED')) return false
  if (done(shipping) && !done(stock)) return false
  return !done(stock) === (shipping.reason === 'STOCK_REQUIRED')
}

export function parseSetupView(value: unknown): SetupView | null {
  if (record(value, ['version', 'status'])) {
    return value.version === 1 && (value.status === 'waiting' || value.status === 'unavailable') ? value as SetupView : null
  }
  if (!record(value, ['version', 'status', 'revision', 'publishedRevision', 'visibility', 'canPublish', 'counts', 'steps'])) return null
  const { counts, steps } = value
  if (value.version !== 1 || value.status !== 'assigned' || !count(value.revision) || value.publishedRevision !== null ||
    value.visibility !== 'unknown' || value.canPublish !== false) return null
  if (!record(counts, ['drafts', 'published', 'eligibleVariants']) || !Object.values(counts).every(count)) return null
  // The producer reads at most 200 products and 1,000 variants, and fails instead of reporting a partial total.
  if ((counts.drafts as number) + (counts.published as number) > 200 || (counts.eligibleVariants as number) > 1000) return null
  if (!Array.isArray(steps) || steps.length !== ids.length || !ids.every((id, index) => step(steps[index], id))) return null
  return consistent(steps as SetupStep[], counts as { drafts: number; published: number; eligibleVariants: number })
    ? value as SetupView : null
}
