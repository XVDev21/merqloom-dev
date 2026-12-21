type Variant = {title:string; currency:'usd'; amount:number; available:true}
type Catalog = {
  eligibleProducts:number; eligibleVariants:number; shown:number
  firstStep:'region'|'product'|'price'|'stock'|null; reason:string|null
  products:{title:string; total:number; shown:number; variants:Variant[]}[]
}
type Draft = {
  version:1; status:'assigned'; name:string; nameRevision:number; revision:number
  preset:'sage'; tagline:string; introduction:string; catalog?:Catalog
}
type Closed = {version:1; status:'waiting'|'unavailable'|'name-required'}

export function normalizeText(raw:string, intro:boolean) {
  if (!raw.isWellFormed()) return null
  const value = (intro ? raw.replaceAll('\r\n','\n') : raw).normalize('NFC')
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(intro ? value.replaceAll('\n','') : value)) return null
  const trimmed = value.trim()
  return [...trimmed].length <= (intro ? 600 : 120) ? trimmed : null
}

export function exact(value:unknown, fields:string):value is Record<string,unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const keys = fields.split(' ')
  return Object.keys(value).length === keys.length && keys.every(key=>Object.hasOwn(value,key))
}
function check(ok:unknown):asserts ok {
  if (!ok) throw new Error('Invalid presentation response')
}
function count(value:unknown,max:number):value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max
}
function title(value:unknown):value is string {
  return typeof value === 'string' && !!value.length && value === value.trim() && value.isWellFormed()
    && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
}
const reasons = new Map([
  ['region',['REGION_NOT_PH_USD']], ['product',['PRODUCT_REQUIRED']],
  ['price',['DRAFT_ONLY','PRICE_MISSING_USD']],
  ['stock',['SOURCE_NOT_DIRECT','STOCK_UNMANAGED','STOCK_BACKORDER','STOCK_NO_LOCATION','STOCK_NONE']],
])
function validateCatalog(value:unknown) {
  check(exact(value,'eligibleProducts eligibleVariants shown firstStep reason products'))
  const {eligibleProducts:n,eligibleVariants:v,shown,firstStep,reason,products} = value
  check(count(n,200) && count(v,1000) && Array.isArray(products) && products.length === shown && shown === Math.min(n,24))
  if (!n) check(v === 0 && typeof firstStep === 'string' && typeof reason === 'string' && reasons.get(firstStep)?.includes(reason))
  else check(firstStep === null && reason === null)
  let total = 0
  for (const product of products) {
    check(exact(product,'title total shown variants') && title(product.title) && count(product.total,1000) && product.total > 0)
    total += product.total
    check(Array.isArray(product.variants) && product.variants.length === product.shown && product.shown === Math.min(product.total,4))
    for (const item of product.variants) {
      check(exact(item,'title amount currency available') && title(item.title) && item.currency === 'usd' && item.available === true
        && typeof item.amount === 'number' && Number.isFinite(item.amount) && item.amount >= 0)
    }
  }
  check(n <= 24 ? total === v : total + n - shown <= v)
}

export function decode(value:unknown,preview:boolean):Draft|Closed {
  if (exact(value,'version status')) {
    check(value.version === 1 && ['waiting','unavailable','name-required'].some(status=>value.status === status))
    return value as Closed
  }
  check(exact(value,'version status name nameRevision revision tagline introduction preset'+(preview?' catalog':'')))
  check(value.version === 1 && value.status === 'assigned' && title(value.name) && value.name.length <= 80)
  check(count(value.nameRevision,2147483647) && value.nameRevision > 0 && count(value.revision,2147483647) && value.preset === 'sage')
  check(typeof value.tagline === 'string' && normalizeText(value.tagline,false) === value.tagline)
  check(typeof value.introduction === 'string' && normalizeText(value.introduction,true) === value.introduction)
  check(value.revision || (!value.tagline && !value.introduction))
  if (preview) validateCatalog(value.catalog)
  return value as Draft
}
