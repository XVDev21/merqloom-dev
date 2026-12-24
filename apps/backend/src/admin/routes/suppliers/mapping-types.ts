// Wire types for the C5a mapping routes (docs/handoffs/C5-MAPPING.md, A4 and A7).
// Declared here so the interface compiles on its own; integration checks them against the producer.

export type Currency = 'USD' | 'PHP'
export type Money = { amount:number; currency:Currency }
export type MappingStatus = 'legacy' | 'draft' | 'approved' | 'retired'
export type RetireReason = 'supplier-discontinued' | 'wrong-sku' | 'replaced' | 'merchant-request'

export type MappingView = {
  id:string
  status:MappingStatus
  origin:'review' | 'legacy-import'
  revision:number | null
  supplierId:string; supplierCode:string; externalSku:string
  variant:{id:string; productId:string | null; sku:string | null; title:string | null} | null
  linked:boolean | null
  cost:Money | null
  createdAt:string; approvedAt:string | null; retiredAt:string | null; retireReason:string | null
}

export type MappingPage = { mappings:MappingView[]; nextOffset:number | null; canMap:boolean }
export type MappingDetail = { mapping:MappingView; canMap:boolean }

export type ExceptionKind = 'LEGACY_UNREVIEWED' | 'DRAFT_WAITING' | 'COST_MISSING' | 'VARIANT_UNAVAILABLE' | 'PRICE_MISSING_USD' |
  'PRICE_INVALID_USD' | 'PRICE_AT_OR_BELOW_COST' | 'COST_CURRENCY_DIFFERS' | 'MAPPING_UNAVAILABLE' | 'STOCK_STALE' | 'OUT_OF_STOCK' |
  'STOCK_UNKNOWN' | 'STOCK_FUTURE' | 'REFRESH_FAILED' | 'REFRESH_PENDING' | 'RECONCILIATION'

export type ExceptionAction = 'adopt-legacy' | 'review-draft' | 'add-cost' | 'retire-or-republish' | 'ask-for-usd-price' |
  'review-price-or-cost' | 'confirm-margin-manually' | 'check-variant-stock-setup' | 'import-fresh-stock' | 'check-supplier-stock' |
  'wait-for-import' | 'escalate-import'

export type SupplierException = {
  kind:ExceptionKind
  owner:string
  blocking:boolean
  action:ExceptionAction
  ageFrom:string
  ageSeconds:number
  mappingRef:string
  reference:{supplierCode:string; externalSku:string; variantSku:string | null}
}

export type ExceptionQueue = { asOf:string; exceptions:SupplierException[] }
export type SkippedRow = { row:number; code:'UNMAPPED' | 'NOT_APPROVED' }
