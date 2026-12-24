import { createHash } from 'node:crypto'

// C5-S pure rules (docs/handoffs/C5-MAPPING.md, A3, A4 and A7): request shapes, money, digests, the state machine and the
// wire views. Nothing here reads a database, the environment or the clock, so it is tested offline.

export const CURRENCIES = ['USD', 'PHP'] as const
export type Currency = typeof CURRENCIES[number]
export const RETIRE_REASONS = ['supplier-discontinued', 'wrong-sku', 'replaced', 'merchant-request'] as const
export type RetireReason = typeof RETIRE_REASONS[number]
export const STATUSES = ['legacy', 'draft', 'approved', 'retired'] as const
export type Status = typeof STATUSES[number]
export type Cost = {amount: number; currency: Currency}

export type MappingView = {
  id: string
  status: Status
  origin: 'review' | 'legacy-import'
  revision: number | null
  supplierId: string
  supplierCode: string
  externalSku: string
  variant: {id: string; productId: string | null; sku: string | null; title: string | null} | null
  linked: boolean | null
  cost: Cost | null
  createdAt: string
  approvedAt: string | null
  retiredAt: string | null
  retireReason: string | null
}

// One fixed HTTP status per code; the code is the only thing a response carries about a failure.
export const ERROR_STATUS = {
  INVALID_REQUEST:400, UNSUPPORTED_CURRENCY:400, SUPPLIER_MAPPING_NOT_FOUND:404,
  REVISION_CONFLICT:409, INVALID_STATE:409, VARIANT_ALREADY_MAPPED:409, SUPPLIER_SKU_RESERVED:409, COST_REQUIRED:409,
  VARIANT_UNAVAILABLE:409, IDEMPOTENCY_CONFLICT:409, EXCEPTIONS_UNAVAILABLE:500, SUPPLIER_UNAVAILABLE:503,
} as const
export type ErrorCode = keyof typeof ERROR_STATUS

export class ReviewError extends Error {
  readonly code: ErrorCode
  readonly status: number
  // The current mapping, only when it is inside the caller's grant.
  readonly mapping?: MappingView
  constructor(code: ErrorCode, mapping?: MappingView) {
    super(code)
    this.name = 'ReviewError'
    this.code = code
    this.status = ERROR_STATUS[code]
    if (mapping) this.mapping = mapping
  }
}

type Parsed<T> = {ok: true; value: T} | {ok: false; code: 'INVALID_REQUEST' | 'UNSUPPORTED_CURRENCY'}
const invalid = {ok:false, code:'INVALID_REQUEST'} as const

const idPattern = /^[A-Za-z0-9_]{1,128}$/
const skuPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const keyPattern = /^[A-Za-z0-9_-]{1,128}$/
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const hasOnly = (value: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every(key => key in value) && Object.keys(value).every(key => required.includes(key) || optional.includes(key))
const matches = (pattern: RegExp, value: unknown): value is string => typeof value === 'string' && pattern.test(value)
const revisionOk = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= 2147483647

// Shape first, then the closed currency list: an unsupported currency never hides a malformed body.
function costShape(value: unknown): {amount: number; currency: string} | null {
  if (!isRecord(value) || !hasOnly(value, ['amount', 'currency'])) return null
  const { amount, currency } = value
  if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0 || !matches(/^[A-Z]{3}$/, currency)) return null
  return {amount, currency}
}
const supported = (currency: string): currency is Currency => (CURRENCIES as readonly string[]).includes(currency)

export function parseDraft(body: unknown): Parsed<{supplierId: string; externalSku: string; variantId: string; idempotencyKey: string; cost?: Cost}> {
  if (!isRecord(body) || !hasOnly(body, ['supplierId', 'externalSku', 'variantId', 'idempotencyKey'], ['cost'])) return invalid
  if (!matches(idPattern, body.supplierId) || !matches(skuPattern, body.externalSku) || !matches(idPattern, body.variantId) ||
      !matches(keyPattern, body.idempotencyKey)) return invalid
  const value = {supplierId:body.supplierId, externalSku:body.externalSku, variantId:body.variantId, idempotencyKey:body.idempotencyKey}
  if (!('cost' in body)) return {ok:true, value}
  const cost = costShape(body.cost)
  if (!cost) return invalid
  if (!supported(cost.currency)) return {ok:false, code:'UNSUPPORTED_CURRENCY'}
  return {ok:true, value:{...value, cost:{amount:cost.amount, currency:cost.currency}}}
}

export function parseAdopt(body: unknown): Parsed<{idempotencyKey: string}> {
  if (!isRecord(body) || !hasOnly(body, ['idempotencyKey']) || !matches(keyPattern, body.idempotencyKey)) return invalid
  return {ok:true, value:{idempotencyKey:body.idempotencyKey}}
}

export function parseApprove(body: unknown): Parsed<{revision: number}> {
  if (!isRecord(body) || !hasOnly(body, ['revision']) || !revisionOk(body.revision)) return invalid
  return {ok:true, value:{revision:body.revision}}
}

export function parseCost(body: unknown): Parsed<{revision: number; cost: Cost}> {
  if (!isRecord(body) || !hasOnly(body, ['revision', 'cost']) || !revisionOk(body.revision)) return invalid
  const cost = costShape(body.cost)
  if (!cost) return invalid
  if (!supported(cost.currency)) return {ok:false, code:'UNSUPPORTED_CURRENCY'}
  return {ok:true, value:{revision:body.revision, cost:{amount:cost.amount, currency:cost.currency}}}
}

export function parseRetire(body: unknown): Parsed<{revision: number; reason: RetireReason}> {
  if (!isRecord(body) || !hasOnly(body, ['revision', 'reason']) || !revisionOk(body.revision) ||
      !(RETIRE_REASONS as readonly unknown[]).includes(body.reason)) return invalid
  return {ok:true, value:{revision:body.revision, reason:body.reason as RetireReason}}
}

export const parseId = (value: unknown): string | null => matches(idPattern, value) ? value : null
export const idKind = (id: string): 'review' | 'base' | null => /^smrev_[A-Za-z0-9_]+$/.test(id) ? 'review' : /^smap_[A-Za-z0-9_]+$/.test(id) ? 'base' : null

export function parseListQuery(query: unknown): Parsed<{status: Status | null; supplier: string | null; offset: number}> {
  if (!isRecord(query) || !Object.keys(query).every(key => ['status', 'supplier', 'offset'].includes(key))) return invalid
  const { status, supplier, offset } = query
  if (status !== undefined && !(typeof status === 'string' && (STATUSES as readonly string[]).includes(status))) return invalid
  if (supplier !== undefined && !matches(idPattern, supplier)) return invalid
  if (offset !== undefined && !matches(/^\d{1,9}$/, offset)) return invalid
  return {ok:true, value:{status:(status as Status | undefined) ?? null, supplier:(supplier as string | undefined) ?? null, offset:offset === undefined ? 0 : Number(offset)}}
}

// Medusa stores a price as a decimal in major units. A cost is an integer of minor units, so the two meet only through this
// conversion: string arithmetic, at most two decimal places (extra places must be zeros), no floating point and no rounding.
export function usdMinorFromMajor(input: unknown): number | 'invalid' | null {
  if (input === null || input === undefined) return null
  const text = typeof input === 'number' ? Number.isFinite(input) ? String(input) : '' : typeof input === 'string' ? input : ''
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(text)
  if (!parts) return 'invalid'
  const fraction = parts[2] ?? ''
  if (/[^0]/.test(fraction.slice(2))) return 'invalid'
  const minor = BigInt(parts[1]) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : 'invalid'
}

const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) :
  isRecord(value) ? Object.fromEntries(Object.keys(value).sort().filter(key => value[key] !== undefined).map(key => [key, canonical(value[key])])) : value
export const requestDigest = (kind: string, body: unknown) => createHash('sha256').update(JSON.stringify([kind, canonical(body)])).digest('hex')

type Action = 'adopt' | 'approve' | 'cost' | 'retire'
const TRANSITIONS: Record<string, readonly Action[]> = {
  legacy:['adopt'],
  draft:['approve', 'cost', 'retire'],
  approved:['cost', 'retire'],
  retired:[],
}
export const allowed = (status: string, action: string) => (TRANSITIONS[status] as readonly string[] | undefined)?.includes(action) ?? false
export const sameCost = (a: Cost | null, b: Cost | null) => a !== null && b !== null && a.amount === b.amount && a.currency === b.currency

type Instant = Date | string | null | undefined
const iso = (value: Instant) => value === null || value === undefined ? null : new Date(value).toISOString()
type VariantColumns = {variant_id: string | null; product_id?: string | null; variant_sku?: string | null; variant_title?: string | null}
const variantOf = (row: VariantColumns) => row.variant_id ? {id:row.variant_id, productId:row.product_id ?? null, sku:row.variant_sku ?? null, title:row.variant_title ?? null} : null

export type ReviewRow = VariantColumns & {
  id: string; status: Exclude<Status, 'legacy'>; origin: 'review' | 'legacy-import'; revision: number; supplier_id: string; supplier_code: string
  external_sku: string; cost_amount: string | number | null; cost_currency: string | null; created_at: Instant; approved_at: Instant
  retired_at: Instant; retire_reason: string | null
}
export function mappingView(row: ReviewRow, context: {linked: boolean}): MappingView {
  return {id:row.id, status:row.status, origin:row.origin, revision:row.revision, supplierId:row.supplier_id, supplierCode:row.supplier_code,
    externalSku:row.external_sku, variant:variantOf(row), linked:row.status === 'approved' ? context.linked : null,
    cost:row.cost_amount === null || row.cost_currency === null ? null : {amount:Number(row.cost_amount), currency:row.cost_currency as Currency},
    createdAt:iso(row.created_at)!, approvedAt:iso(row.approved_at), retiredAt:iso(row.retired_at), retireReason:row.retire_reason}
}

export type LegacyRow = VariantColumns & {id: string; supplier_id: string; supplier_code: string; external_sku: string; created_at: Instant}
export function legacyView(row: LegacyRow): MappingView {
  return {id:row.id, status:'legacy', origin:'legacy-import', revision:null, supplierId:row.supplier_id, supplierCode:row.supplier_code,
    externalSku:row.external_sku, variant:variantOf(row), linked:null, cost:null, createdAt:iso(row.created_at)!, approvedAt:null, retiredAt:null, retireReason:null}
}
