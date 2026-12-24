import { decideFreshness, type RefreshStatus } from './freshness'
import { compareUtc, isUtcTimestamp } from './time'

// C5-Q: the supplier mapping exception queue (docs/handoffs/C5-MAPPING.md, A4 and A6).
// A pure function of one snapshot and an injected clock: no database, network, environment or wall clock.
// Exceptions are recomputed on every read and never stored. Invalid input throws, so a failed read can never look like a clear queue.

export class ExceptionInputError extends Error {
  readonly field: string
  // The message names the offending field only. It never echoes a value, so a cost, SKU or timestamp cannot reach a log.
  constructor(field: string) {
    super(`Invalid exception input: ${field}`)
    this.name = 'ExceptionInputError'
    this.field = field
  }
}

// Table order. It is the second sort key of the queue.
export const EXCEPTION_KINDS = [
  'LEGACY_UNREVIEWED', 'DRAFT_WAITING', 'COST_MISSING', 'VARIANT_UNAVAILABLE', 'PRICE_MISSING_USD', 'PRICE_INVALID_USD',
  'PRICE_AT_OR_BELOW_COST', 'COST_CURRENCY_DIFFERS', 'MAPPING_UNAVAILABLE', 'STOCK_STALE', 'OUT_OF_STOCK', 'STOCK_UNKNOWN',
  'STOCK_FUTURE', 'REFRESH_FAILED', 'REFRESH_PENDING', 'RECONCILIATION',
] as const
export type ExceptionKind = typeof EXCEPTION_KINDS[number]
export type ExceptionAction =
  | 'adopt-legacy' | 'review-draft' | 'add-cost' | 'retire-or-republish' | 'ask-for-usd-price' | 'review-price-or-cost'
  | 'confirm-margin-manually' | 'check-variant-stock-setup' | 'import-fresh-stock' | 'check-supplier-stock' | 'wait-for-import'
  | 'escalate-import'

// Only the two E3 margin kinds are advisory. Every other kind stops the mapping from supplying its variant.
const TABLE: Record<ExceptionKind, {action: ExceptionAction; blocking: boolean}> = {
  LEGACY_UNREVIEWED:{action:'adopt-legacy', blocking:true},
  DRAFT_WAITING:{action:'review-draft', blocking:true},
  COST_MISSING:{action:'add-cost', blocking:true},
  VARIANT_UNAVAILABLE:{action:'retire-or-republish', blocking:true},
  PRICE_MISSING_USD:{action:'ask-for-usd-price', blocking:true},
  PRICE_INVALID_USD:{action:'ask-for-usd-price', blocking:true},
  PRICE_AT_OR_BELOW_COST:{action:'review-price-or-cost', blocking:false},
  COST_CURRENCY_DIFFERS:{action:'confirm-margin-manually', blocking:false},
  MAPPING_UNAVAILABLE:{action:'check-variant-stock-setup', blocking:true},
  STOCK_STALE:{action:'import-fresh-stock', blocking:true},
  OUT_OF_STOCK:{action:'check-supplier-stock', blocking:true},
  STOCK_UNKNOWN:{action:'import-fresh-stock', blocking:true},
  STOCK_FUTURE:{action:'check-supplier-stock', blocking:true},
  REFRESH_FAILED:{action:'import-fresh-stock', blocking:true},
  REFRESH_PENDING:{action:'wait-for-import', blocking:true},
  RECONCILIATION:{action:'escalate-import', blocking:true},
}

export type MappingStatus = 'legacy' | 'draft' | 'approved' | 'retired'
export type MappingOrigin = 'review' | 'legacy-import'
export type ExceptionSnapshot = {
  review: {
    id: string                       // the review ID, or the base mapping ID for a legacy row
    status: MappingStatus
    origin: MappingOrigin
    supplierCode: string
    externalSku: string
    createdAt: string                // UTC; the draft time, or the base row's creation for a legacy row
    approvedAt: string | null
    retiredAt: string | null
    costUpdatedAt: string | null
    costAmount: number | null        // minor units; never converted
    costCurrency: string | null      // three uppercase letters; the route owns the closed list
  }
  variant?: {
    available: boolean
    usdPrice: number | 'invalid' | null   // minor units, or null for no base USD price
    sku: string | null
  }
  freshness?: {
    mappingLinked: boolean
    latestRefresh?: RefreshStatus
    observation?: {quantity: number; observedAt: string}
    thresholdMs?: number
  }
  // The import run that decided `latestRefresh`: the active run if one is active, otherwise the latest.
  run?: {status: RefreshStatus; createdAt: string; completedAt: string | null} | null
}
export type Exception = {
  kind: ExceptionKind
  owner: 'operator'
  blocking: boolean
  action: ExceptionAction
  ageFrom: string
  mappingRef: string
  reference: {supplierCode: string; externalSku: string; variantSku: string | null}
}

const STATUSES: readonly string[] = ['legacy', 'draft', 'approved', 'retired']
const ORIGINS: readonly string[] = ['review', 'legacy-import']
const REFRESH: readonly string[] = ['running', 'succeeded', 'rejected', 'failed', 'reconciliation']

const fail = (field: string): never => { throw new ExceptionInputError(field) }
const record = (value: unknown, field: string): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : fail(field)
const text = (value: unknown, field: string): string => typeof value === 'string' && value.length > 0 ? value : fail(field)
const utc = (value: unknown, field: string): string => isUtcTimestamp(value) ? value : fail(field)
const utcOrNull = (value: unknown, field: string): string | null => value === null ? null : utc(value, field)
const minor = (value: unknown, field: string): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fail(field)
const later = (a: string, b: string | null): string => b !== null && compareUtc(b, a) > 0 ? b : a

function parse(snapshot: unknown, now: unknown) {
  if (!(now instanceof Date) || !Number.isFinite(now.valueOf())) fail('now')
  const root = record(snapshot, 'snapshot')
  const review = record(root.review, 'review')
  const status = review.status as MappingStatus
  if (typeof review.status !== 'string' || !STATUSES.includes(review.status)) fail('review.status')
  const origin = review.origin as MappingOrigin
  if (typeof review.origin !== 'string' || !ORIGINS.includes(review.origin)) fail('review.origin')
  const costAmount = review.costAmount === null ? null : minor(review.costAmount, 'review.costAmount')
  const costCurrency = review.costCurrency === null ? null :
    typeof review.costCurrency === 'string' && /^[A-Z]{3}$/.test(review.costCurrency) ? review.costCurrency : fail('review.costCurrency')
  if ((costAmount === null) !== (costCurrency === null)) fail('review.cost')
  const createdAt = utc(review.createdAt, 'review.createdAt')
  const approvedAt = utcOrNull(review.approvedAt, 'review.approvedAt')
  utcOrNull(review.retiredAt, 'review.retiredAt')
  const costUpdatedAt = utcOrNull(review.costUpdatedAt, 'review.costUpdatedAt')
  const parsed = {
    id: text(review.id, 'review.id'), status, origin, createdAt, costUpdatedAt, costAmount, costCurrency,
    supplierCode: text(review.supplierCode, 'review.supplierCode'), externalSku: text(review.externalSku, 'review.externalSku'),
    // An approved legacy-import row may have no approval time; it then ages from its creation.
    approvedAt: approvedAt ?? (status === 'approved' ? origin === 'legacy-import' ? createdAt : fail('review.approvedAt') : createdAt),
  }
  const needed = status === 'approved'
  let variant: {available: boolean; usdPrice: number | 'invalid' | null; sku: string | null} | undefined
  if (root.variant !== undefined || needed) {
    const value = record(root.variant, 'variant')
    if (typeof value.available !== 'boolean') fail('variant.available')
    if (value.sku !== null && typeof value.sku !== 'string') fail('variant.sku')
    variant = {available:value.available as boolean, sku:value.sku as string | null,
      usdPrice:value.usdPrice === null || value.usdPrice === 'invalid' ? value.usdPrice : minor(value.usdPrice, 'variant.usdPrice')}
  }
  let freshness: {mappingLinked: boolean; latestRefresh?: RefreshStatus; observation?: {quantity: number; observedAt: string}; thresholdMs?: number} | undefined
  let run: {status: RefreshStatus; createdAt: string; completedAt: string | null} | null | undefined
  if (root.freshness !== undefined || needed) {
    const value = record(root.freshness, 'freshness')
    if (typeof value.mappingLinked !== 'boolean') fail('freshness.mappingLinked')
    if (value.latestRefresh !== undefined && (typeof value.latestRefresh !== 'string' || !REFRESH.includes(value.latestRefresh))) fail('freshness.latestRefresh')
    if (value.thresholdMs !== undefined && typeof value.thresholdMs !== 'number') fail('freshness.thresholdMs')
    let observation: {quantity: number; observedAt: string} | undefined
    if (value.observation !== undefined) {
      const seen = record(value.observation, 'freshness.observation')
      if (typeof seen.quantity !== 'number') fail('freshness.observation.quantity')
      observation = {quantity:seen.quantity as number, observedAt:utc(seen.observedAt, 'freshness.observation.observedAt')}
    }
    freshness = {mappingLinked:value.mappingLinked as boolean, latestRefresh:value.latestRefresh as RefreshStatus | undefined, observation,
      ...(value.thresholdMs !== undefined && {thresholdMs:value.thresholdMs as number})}
  }
  if (root.run !== undefined || needed) {
    if (root.run === undefined) fail('run')
    run = root.run === null ? null : (() => {
      const value = record(root.run, 'run')
      if (typeof value.status !== 'string' || !REFRESH.includes(value.status)) fail('run.status')
      return {status:value.status as RefreshStatus, createdAt:utc(value.createdAt, 'run.createdAt'), completedAt:utcOrNull(value.completedAt, 'run.completedAt')}
    })()
  }
  if (needed) {
    // The run is the one that decided `latestRefresh`: both exist together and agree.
    if (freshness!.latestRefresh === undefined ? run !== null : run === null || run!.status !== freshness!.latestRefresh) fail('run')
  }
  return {now:now as Date, review:parsed, variant, freshness, run:run ?? null}
}

// One mapping's exceptions, oldest first, then in table order.
export function exceptionsFor(snapshot: ExceptionSnapshot, now: Date): Exception[] {
  const { review, variant, freshness, run, now: clock } = parse(snapshot, now)
  const found: Exception[] = []
  const add = (kind: ExceptionKind, ageFrom: string) => found.push({kind, owner:'operator', blocking:TABLE[kind].blocking, action:TABLE[kind].action,
    ageFrom, mappingRef:review.id, reference:{supplierCode:review.supplierCode, externalSku:review.externalSku, variantSku:variant?.sku ?? null}})
  const hasCost = review.costAmount !== null
  if (review.status === 'retired') return []
  if (review.status === 'legacy') add('LEGACY_UNREVIEWED', review.createdAt)
  if (review.status === 'draft') add('DRAFT_WAITING', review.createdAt)
  if (review.status !== 'legacy' && !hasCost) add('COST_MISSING', review.createdAt)
  if (review.status === 'approved') {
    const approvedAt = review.approvedAt
    // The freshness decision runs first, so an invalid configuration throws even when another kind suppresses the stock kinds.
    const decision = decideFreshness({...freshness!, now:clock})
    if (decision.reason === 'INVALID_CONFIGURATION') fail('freshness')
    if (!variant!.available) add('VARIANT_UNAVAILABLE', approvedAt)
    else {
      const price = variant!.usdPrice
      if (price === null) add('PRICE_MISSING_USD', approvedAt)
      else if (price === 'invalid') add('PRICE_INVALID_USD', approvedAt)
      if (hasCost) {
        const marginFrom = later(approvedAt, review.costUpdatedAt)
        if (review.costCurrency !== 'USD') add('COST_CURRENCY_DIFFERS', marginFrom)
        else if (typeof price === 'number' && price <= review.costAmount!) add('PRICE_AT_OR_BELOW_COST', marginFrom)
      }
      const runStart = run?.createdAt ?? approvedAt
      const runEnd = run?.completedAt ?? runStart
      switch (decision.reason) {
        case 'FRESH': break
        case 'MAPPING_UNAVAILABLE': add('MAPPING_UNAVAILABLE', approvedAt); break
        case 'STALE': add('STOCK_STALE', decision.observedAt ?? fail('freshness')); break
        case 'OUT_OF_STOCK': add('OUT_OF_STOCK', decision.observedAt ?? fail('freshness')); break
        case 'UNKNOWN': add('STOCK_UNKNOWN', runEnd); break
        case 'FUTURE': add('STOCK_FUTURE', runEnd); break
        case 'REFRESH_FAILED': add('REFRESH_FAILED', runEnd); break
        case 'REFRESH_PENDING': add('REFRESH_PENDING', runStart); break
        case 'RECONCILIATION': add('RECONCILIATION', runStart); break
        default: fail('freshness')
      }
    }
  }
  return orderExceptions(found)
}

// The only cross-mapping ordering: age (UTC, full fractional precision), then table order of kind, then mapping reference.
export function orderExceptions(list: readonly Exception[]): Exception[] {
  if (!Array.isArray(list)) fail('list')
  for (const entry of list) {
    const value = record(entry, 'exception')
    if (typeof value.kind !== 'string' || !(EXCEPTION_KINDS as readonly string[]).includes(value.kind)) fail('exception.kind')
    utc(value.ageFrom, 'exception.ageFrom')
    text(value.mappingRef, 'exception.mappingRef')
  }
  const rank = (kind: ExceptionKind) => EXCEPTION_KINDS.indexOf(kind)
  return [...list].sort((a, b) => compareUtc(a.ageFrom, b.ageFrom) || rank(a.kind) - rank(b.kind) ||
    (a.mappingRef < b.mappingRef ? -1 : a.mappingRef > b.mappingRef ? 1 : 0))
}
