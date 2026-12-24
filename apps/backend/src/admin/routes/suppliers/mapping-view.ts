// Pure view logic for the mapping and exception sections. No React, no requests.
import type { Currency, ExceptionAction, ExceptionKind, MappingStatus, MappingView, Money, RetireReason, SkippedRow,
  SupplierException } from './mapping-types'

export const currencies:readonly Currency[] = ['USD', 'PHP']

// Both supported currencies have two decimal places. The amount is built from the digits: no floating point, no rounding.
export function parseAmount(input:string):number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(input.trim())
  if (!match) return null
  const minor = BigInt(match[1] + (match[2] ?? '').padEnd(2, '0'))
  return minor <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minor) : null
}

export function inputAmount(minor:number):string {
  const digits = String(minor).padStart(3, '0')
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`
}

export function formatMoney({amount, currency}:Money):string {
  const [whole, fraction] = inputAmount(amount).split('.')
  return `${currency} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`
}

export function formatAge(seconds:number):string {
  if (seconds < 60) return 'under 1 min'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h`
  const days = Math.floor(seconds / 86_400)
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

export type Keyed = { fingerprint:string; key:string }

const canonical = (value:unknown):string => JSON.stringify(value, (_name, item) =>
  item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
    : item)

// One idempotency key per distinct body: a retry reuses it, a changed field gets a new one.
export function keyedAction(previous:Keyed | null, body:unknown, newKey:() => string):Keyed {
  const fingerprint = canonical(body)
  return previous?.fingerprint === fingerprint ? previous : {fingerprint, key:newKey()}
}

export type DraftForm = { supplierId:string; externalSku:string; variantId:string; amount:string; currency:Currency }
export type DraftBody = { supplierId:string; externalSku:string; variantId:string; cost?:Money }

export function draftBody(form:DraftForm):{body:DraftBody} | {invalid:'supplier' | 'sku' | 'variant' | 'amount'} {
  const externalSku = form.externalSku.trim()
  if (!form.supplierId) return {invalid:'supplier'}
  if (!externalSku) return {invalid:'sku'}
  if (!form.variantId) return {invalid:'variant'}
  const body:DraftBody = {supplierId:form.supplierId, externalSku, variantId:form.variantId}
  if (!form.amount.trim()) return {body}
  const amount = parseAmount(form.amount)
  return amount === null ? {invalid:'amount'} : {body:{...body, cost:{amount, currency:form.currency}}}
}

export type Failure = { status:number; code?:string; mapping?:MappingView }

// With the proof off, every mapping route answers an empty 404.
export const isGateOff = ({status, code}:Failure) => status === 404 && !code

export type Intent = {type:'draft'} | {type:'adopt'} | {type:'approve'} | {type:'cost'; cost:Money} | {type:'retire'}
export type Outcome = { kind:'landed' | 'conflict' | 'rejected' | 'denied' | 'missing' | 'unconfirmed'; message:string; mapping?:MappingView }

function landed(intent:Intent, current:MappingView) {
  switch (intent.type) {
    case 'approve': return current.status === 'approved' && current.linked !== false
    case 'cost': return current.status !== 'retired' && current.cost?.amount === intent.cost.amount && current.cost.currency === intent.cost.currency
    case 'retire': return current.status === 'retired'
    case 'adopt': return current.status === 'draft'
    case 'draft': return false
  }
}

const refusals:Record<string, string> = {
  VARIANT_ALREADY_MAPPED:'This variant already has a draft or approved mapping. Retire that one first.',
  SUPPLIER_SKU_RESERVED:'This supplier SKU is already in use and cannot be drafted again.',
  COST_REQUIRED:'Add the supplier cost before approving.',
  VARIANT_UNAVAILABLE:'This variant is not available in the store. Check that its product is published and in the store’s sales channel.',
  IDEMPOTENCY_CONFLICT:'This request no longer matches the first attempt. Check the list before sending it again.',
  UNSUPPORTED_CURRENCY:'Costs can only be recorded in USD or PHP.',
  INVALID_REQUEST:'Some details were not accepted. Check the fields and try again.',
}

export function writeOutcome(failure:Failure, intent:Intent):Outcome {
  const {status, code, mapping} = failure
  const current = mapping && {mapping}
  if (status === 401 || status === 403) return {kind:'denied', message:'You no longer have permission to change mappings.'}
  if (status === 404) return {kind:'missing', message:'This mapping is no longer available to you.'}
  if (status === 409 && mapping && landed(intent, mapping)) return {kind:'landed', message:'This change is already saved.', mapping}
  if (code === 'REVISION_CONFLICT' || code === 'INVALID_STATE') return {kind:'conflict', ...current,
    message:'This mapping changed before your request. Nothing was saved. Check its current state.'}
  if (status === 400 || status === 409) return {kind:'rejected', ...current,
    message:(code && refusals[code]) || 'The request was refused. Nothing was saved.'}
  return {kind:'unconfirmed', message:'We could not confirm the change. Retrying is safe.'}
}

// A lost answer may still have landed; a fresh read of the mapping settles it.
export function settledOutcome(outcome:Outcome, intent:Intent, current:MappingView | undefined):Outcome {
  return outcome.kind === 'unconfirmed' && current && landed(intent, current)
    ? {kind:'landed', message:'This change is already saved.', mapping:current}
    : outcome
}

export type NextStep = { label:string; target:'mapping' | 'stock' | 'history' }

const steps:Record<ExceptionAction, NextStep> = {
  'adopt-legacy':{label:'Adopt for review', target:'mapping'},
  'review-draft':{label:'Review draft', target:'mapping'},
  'add-cost':{label:'Add supplier cost', target:'mapping'},
  'retire-or-republish':{label:'Republish or retire', target:'mapping'},
  'ask-for-usd-price':{label:'Ask for a USD price', target:'mapping'},
  'review-price-or-cost':{label:'Review price and cost', target:'mapping'},
  'confirm-margin-manually':{label:'Confirm margin by hand', target:'mapping'},
  'check-variant-stock-setup':{label:'Check variant stock setup', target:'mapping'},
  'import-fresh-stock':{label:'Import fresh stock', target:'stock'},
  'check-supplier-stock':{label:'Check stock with supplier', target:'stock'},
  'wait-for-import':{label:'Wait for the running import', target:'history'},
  // Reconciliation is escalated; nothing here may clear the claim (MQ-202).
  'escalate-import':{label:'Escalate the import', target:'history'},
}

// Retiring asks first when it removes a stock link or reserves the SKU: an approved mapping, or an adopted draft, which
// still has the link its import made. Null means there is nothing to lose.
export function retireWarning({status, origin, externalSku}:Pick<MappingView, 'status' | 'origin' | 'externalSku'>):string | null {
  const reserved = `The supplier SKU ${externalSku} cannot be used again for a new mapping.`
  if (status === 'approved') return `This stops the mapping from supplying its variant. ${reserved}`
  if (status === 'draft' && origin === 'legacy-import') return `The variant stops receiving stock through the imported mapping. ${reserved}`
  return null
}

// While a retirement is unfinished the only next step is to finish it, though the server would still take a cost.
export const costEditable = ({status, linked}:Pick<MappingView, 'status' | 'linked'>) =>
  status === 'draft' || (status === 'approved' && linked !== false)

export function nextStep({action}:SupplierException, linked?:boolean | null):NextStep {
  return action === 'check-variant-stock-setup' && linked === false
    ? {label:'Retirement not finished', target:'mapping'}
    : steps[action]
}

export const kindLabel:Record<ExceptionKind, string> = {
  LEGACY_UNREVIEWED:'Imported before review',
  DRAFT_WAITING:'Draft waiting for review',
  COST_MISSING:'Supplier cost missing',
  VARIANT_UNAVAILABLE:'Variant unavailable',
  PRICE_MISSING_USD:'No USD price',
  PRICE_INVALID_USD:'USD price not usable',
  PRICE_AT_OR_BELOW_COST:'Price at or below cost',
  COST_CURRENCY_DIFFERS:'Cost in another currency',
  MAPPING_UNAVAILABLE:'Variant not linked for stock',
  STOCK_STALE:'Stock out of date',
  OUT_OF_STOCK:'Supplier out of stock',
  STOCK_UNKNOWN:'No verified stock',
  STOCK_FUTURE:'Stock time is in the future',
  REFRESH_FAILED:'Stock import failed',
  REFRESH_PENDING:'Stock import running',
  RECONCILIATION:'Stock needs reconciliation',
}

export const statusLabel:Record<MappingStatus, string> = {legacy:'Needs adoption', draft:'Draft', approved:'Approved', retired:'Retired'}

export const reasonLabel:Record<RetireReason, string> = {
  'supplier-discontinued':'Supplier discontinued it',
  'wrong-sku':'Wrong SKU',
  replaced:'Replaced',
  'merchant-request':'Merchant asked',
}

export function skippedSummary(skipped:SkippedRow[] | undefined):string {
  return ([['UNMAPPED', 'no mapping'], ['NOT_APPROVED', 'mapping not approved']] as const).flatMap(([code, reason]) => {
    const rows = (skipped ?? []).filter(item => item.code === code).map(item => item.row)
    return rows.length ? [`Skipped ${rows.length === 1 ? 'row' : 'rows'} ${rows.join(', ')}: ${reason}.`] : []
  }).join(' ')
}
