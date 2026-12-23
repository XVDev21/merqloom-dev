import type { MedusaContainer } from '@medusajs/framework'
import type { IPricingModuleService } from '@medusajs/framework/types'
import { ContainerRegistrationKeys, Modules, type createPgConnection } from '@medusajs/framework/utils'
import { liveAssignment } from './activation'

// SetupView v1 (docs/handoffs/C2-SETUP.md): a private, read-only aggregate of the assigned store's setup.
// It is served only in a verified disposable commercial proof and never writes.

type Database = ReturnType<typeof createPgConnection>
type Row = Record<string, any>

export const setupDatabaseName = 'mq_c2_setup'
export const setupMarker = 'merqloom.c2_setup=enabled'
export const productLimit = 200
export const variantLimit = 1000
const configurationLimit = 1000
const batchSize = 500

export const stepIds = ['identity', 'region', 'product', 'price', 'stock', 'shipping', 'policy', 'preview', 'publish'] as const
type StepId = typeof stepIds[number]
type State = 'done' | 'blocked' | 'unknown' | 'unavailable'
type Step = { id:StepId; state:State; reason:string | null }
type Counts = { drafts:number; published:number; eligibleVariants:number }
export type SetupView =
  | { version:1; status:'waiting' | 'unavailable' }
  | { version:1; status:'assigned'; revision:number; publishedRevision:null; visibility:'unknown'; canPublish:false;
      counts:Counts; steps:Step[] }

// Any failure to read reliably becomes HTTP 503 SETUP_UNAVAILABLE, never a partial or an access-loss answer.
export class SetupUnavailable extends Error {}
const unavailable = (why:string):never => { throw new SetupUnavailable(why) }

export function setupProofEnabled(env:NodeJS.ProcessEnv = process.env) {
  if (env.MERQLOOM_BOOTSTRAP_PROFILE !== 'commercial' || env.MERQLOOM_C2_SETUP_PROOF !== 'yes') return false
  const target = URL.parse(env.DATABASE_URL ?? '')
  return !!target && ['postgres:', 'postgresql:'].includes(target.protocol) && target.pathname === '/' + setupDatabaseName
}

const database = (container:MedusaContainer) => container.resolve<Database>(ContainerRegistrationKeys.PG_CONNECTION)

// The runner provisions and marks the database. A session setting can be spoofed by connection options,
// so only the database-level entry (setrole 0) for the connected database counts.
let verification:Promise<boolean> | undefined
export function setupDatabaseVerified(container:MedusaContainer) {
  verification ??= database(container).raw(`
    select current_database() = ? as named, exists (
      select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase
      where d.datname = current_database() and s.setrole = 0 and ? = any(s.setconfig)
    ) as marked`, [setupDatabaseName, setupMarker])
    .then(({ rows }:{ rows:Row[] }) => rows[0]?.named === true && rows[0]?.marked === true)
    .catch(() => { verification = undefined; return false })
  return verification
}

async function bounded<T extends Row>(query:any, limit = configurationLimit):Promise<T[]> {
  const rows = await query.limit(limit + 1)
  if (rows.length > limit) unavailable('configuration exceeds the read bound')
  return rows
}

async function batched<T extends Row>(values:string[], read:(chunk:string[]) => Promise<T[]>) {
  const rows:T[] = []
  for (let start = 0; start < values.length; start += batchSize) rows.push(...await read(values.slice(start, start + batchSize)))
  return rows
}

const group = <T extends Row>(rows:T[], key:string) => {
  const map = new Map<string, T[]>()
  for (const row of rows) map.set(row[key], [...map.get(row[key]) ?? [], row])
  return map
}
const unique = (values:string[]) => [...new Set(values)]
const quantity = (value:unknown) => value === null || value === undefined ? null : Number(value)
const amountValid = (value:unknown) => value !== null && value !== undefined && Number.isFinite(Number(value)) && Number(value) >= 0
const ruleValue = (value:unknown) => typeof value === 'string' ? value : JSON.stringify(value)

// A base row has no price list, at most one rule restricting it to the PH region, and applies to quantity one.
function unconditional(price:Row, rules:Row[], regionId:string) {
  const min = quantity(price.min_quantity), max = quantity(price.max_quantity)
  return price.price_list_id === null && amountValid(price.amount) && (min === null || min === 1) && (max === null || max >= 1) &&
    Number(price.rules_count ?? 0) === rules.length && rules.length <= 1 &&
    rules.every(rule => rule.attribute === 'region_id' && (rule.operator ?? 'eq') === 'eq' && rule.value === regionId)
}

export type Catalog = {
  regionOk:boolean; drafts:number; published:number; eligible:number
  price:string | null; stock:string | null; shipping:{ state:State; reason:string | null } | null
  // The eligible variants before the shipping check, with their products and calculated USD unit amounts.
  candidates:EligibleVariant[]
}
export type EligibleVariant = {
  id:string; title:string | null
  product:{ id:string; handle:string; title:string | null }
  amount:number
}
export type EligibleCatalog = Omit<Catalog, 'shipping'>

// The exact SetupView eligibility (C2-SETUP native data rules) for the private presentation preview. It stops
// before the shipping check, which never excludes a preview variant.
export const readEligible = (container:MedusaContainer, storeId:string):Promise<EligibleCatalog> =>
  readCatalog(container, storeId, false)

// Exported for C2-PUB publication readiness (docs/handoffs/C2-PUBLICATION.md); SetupView v1 is unchanged.
export async function readCatalog(container:MedusaContainer, storeId:string, withShipping = true):Promise<Catalog> {
  const pricing = container.resolve<IPricingModuleService>(Modules.PRICING)
  return database(container).transaction(async (db:any) => {
    const store = await db('store').where({ id:storeId }).whereNull('deleted_at')
      .first('id', 'default_sales_channel_id', 'default_region_id')
    if (!store?.default_sales_channel_id) unavailable('store')
    const channel = await db('sales_channel').where({ id:store.default_sales_channel_id }).whereNull('deleted_at')
      .first('id', 'is_disabled')
    if (!channel || channel.is_disabled) unavailable('channel')

    const phRegions = await bounded<Row>(db('region_country as c').join('region as r', 'r.id', 'c.region_id')
      .where('c.iso_2', 'ph').whereNull('c.deleted_at').whereNull('r.deleted_at').select('r.id', 'r.currency_code'))
    const defaults = await bounded<Row>(db('store_currency').where({ store_id:store.id, is_default:true })
      .whereNull('deleted_at').select('currency_code'))
    const regionOk = phRegions.length === 1 && phRegions[0].currency_code === 'usd' &&
      store.default_region_id === phRegions[0].id && defaults.length === 1 && defaults[0].currency_code === 'usd'
    const regionId:string | null = regionOk ? phRegions[0].id : null

    const products = await bounded<Row>(db('product as p').join('product_sales_channel as l', 'l.product_id', 'p.id')
      .where('l.sales_channel_id', channel.id).whereNull('l.deleted_at').whereNull('p.deleted_at')
      .whereIn('p.status', ['draft', 'published']).distinctOn('p.id').orderBy('p.id')
      .select('p.id', 'p.status', 'p.metadata', 'p.handle', 'p.title'), productLimit)
    const drafts = products.filter(product => product.status === 'draft').length
    const publishedProducts = products.filter(product => product.status === 'published')
    const variants = products.length ? await bounded<Row>(db('product_variant')
      .whereIn('product_id', products.map(product => product.id)).whereNull('deleted_at').orderBy('id')
      .select('id', 'product_id', 'title', 'manage_inventory', 'allow_backorder'), variantLimit) : []
    const productOf = new Map(products.map(product => [product.id, product]))
    const publishedVariants = variants.filter(variant => productOf.get(variant.product_id)?.status === 'published')

    const catalog:Catalog = { regionOk, drafts, published:publishedProducts.length, eligible:0, price:null, stock:null, shipping:null,
      candidates:[] }
    if (!regionOk) { catalog.price = 'REGION_NOT_PH_USD'; return catalog }
    if (!products.length) { catalog.price = 'PRODUCT_REQUIRED'; return catalog }
    if (!publishedVariants.length) { catalog.price = 'DRAFT_ONLY'; return catalog }

    // Price: an unconditional USD base row and a native anonymous calculated USD amount for quantity one.
    const priceLinks = await batched(publishedVariants.map(variant => variant.id), chunk =>
      db('product_variant_price_set as l').join('price_set as s', 's.id', 'l.price_set_id').whereIn('l.variant_id', chunk)
        .whereNull('l.deleted_at').whereNull('s.deleted_at').select('l.variant_id', 'l.price_set_id'))
    const setsOf = group(priceLinks, 'variant_id')
    if ([...setsOf.values()].some(links => links.length > 1)) unavailable('variant has several price sets')
    const priceSets = unique(priceLinks.map(link => link.price_set_id))
    const prices = await batched(priceSets, chunk => db('price').whereIn('price_set_id', chunk).whereNull('deleted_at')
      .whereNull('price_list_id').where('currency_code', 'usd')
      .select('id', 'price_set_id', 'amount', 'min_quantity', 'max_quantity', 'price_list_id', 'rules_count'))
    const priceRules = group(await batched(prices.map(price => price.id), chunk => db('price_rule').whereIn('price_id', chunk)
      .whereNull('deleted_at').select('price_id', 'attribute', 'operator', 'value')), 'price_id')
    const baseSets = new Set(prices.filter(price => unconditional(price, priceRules.get(price.id) ?? [], regionId!))
      .map(price => price.price_set_id))
    const calculated = baseSets.size ? await pricing.calculatePrices({ id:[...baseSets] },
      { context:{ currency_code:'usd', region_id:regionId!, quantity:1 } }) : []
    const amountOf = new Map(calculated.filter(price => price.currency_code === 'usd' && amountValid(price.calculated_amount))
      .map(price => [price.id, Number(price.calculated_amount)]))
    const calculatedSets = new Set(amountOf.keys())
    const priced = publishedVariants.filter(variant => {
      const set = setsOf.get(variant.id)?.[0]?.price_set_id
      return set && baseSets.has(set) && calculatedSets.has(set)
    })
    if (!priced.length) { catalog.price = 'PRICE_MISSING_USD'; return catalog }

    // Stock: keep the price-qualified candidates through each predicate; report the one removing the last.
    let candidates = priced
    const narrow = (reason:string, keep:(variant:Row) => boolean) => {
      if (catalog.stock) return
      candidates = candidates.filter(keep)
      if (!candidates.length) catalog.stock = reason
    }
    const mapped = new Set((await batched(priced.map(variant => variant.id), chunk =>
      db('product_product_variant_supplier_supplier_mapping').whereIn('product_variant_id', chunk).whereNull('deleted_at')
        .select('product_variant_id'))).map(link => link.product_variant_id))
    narrow('SOURCE_NOT_DIRECT', variant => productOf.get(variant.product_id)?.metadata?.source === 'direct' && !mapped.has(variant.id))
    narrow('STOCK_UNMANAGED', variant => variant.manage_inventory === true)
    narrow('STOCK_BACKORDER', variant => variant.allow_backorder === false)
    const linked = await bounded<Row>(db('sales_channel_stock_location as l').join('stock_location as s', 's.id', 'l.stock_location_id')
      .where('l.sales_channel_id', channel.id).whereNull('l.deleted_at').whereNull('s.deleted_at').distinct('s.id').orderBy('s.id'))
    const locations = linked.map(location => location.id as string)
    narrow('STOCK_NO_LOCATION', () => locations.length > 0)
    const qualifying = new Map<string, string[]>()
    if (!catalog.stock) {
      const links = await batched(candidates.map(variant => variant.id), chunk =>
        db('product_variant_inventory_item as l').leftJoin('inventory_item as i', 'i.id', 'l.inventory_item_id')
          .whereIn('l.variant_id', chunk).whereNull('l.deleted_at')
          .select('l.variant_id', 'l.inventory_item_id', 'l.required_quantity', 'i.id as item', 'i.deleted_at as item_deleted'))
      // An active component link must name a live item with a valid quantity; dropping it could pass a kit falsely.
      if (links.some(link => !link.item || link.item_deleted !== null || !(Number(link.required_quantity ?? 1) > 0) ||
          !Number.isFinite(Number(link.required_quantity ?? 1)))) unavailable('incomplete inventory relation')
      const components = group(links, 'variant_id')
      const items = unique([...components.values()].flat().map(component => component.inventory_item_id))
      const levels = await batched(items, chunk => db('inventory_level').whereIn('inventory_item_id', chunk)
        .whereIn('location_id', locations).whereNull('deleted_at')
        .select('inventory_item_id', 'location_id', 'stocked_quantity', 'reserved_quantity'))
      const levelAt = new Map(levels.map(level => [level.inventory_item_id + '\n' + level.location_id, level]))
      for (const variant of candidates) {
        const needed = components.get(variant.id) ?? []
        // One location must cover every component for one unit; quantities are never pooled.
        const covering = needed.length ? locations.filter(location => needed.every(component => {
          const level = levelAt.get(component.inventory_item_id + '\n' + location)
          const required = Number(component.required_quantity ?? 1)
          const available = level ? Number(level.stocked_quantity) - Number(level.reserved_quantity) : NaN
          return Number.isFinite(available) && available >= required
        })) : []
        if (covering.length) qualifying.set(variant.id, covering)
      }
      narrow('STOCK_NONE', variant => qualifying.has(variant.id))
    }
    if (catalog.stock) return catalog
    catalog.eligible = candidates.length
    catalog.candidates = candidates.map(variant => {
      const product = productOf.get(variant.product_id)!
      return { id:variant.id, title:variant.title ?? null, amount:amountOf.get(setsOf.get(variant.id)![0].price_set_id)!,
        product:{ id:product.id, handle:product.handle, title:product.title ?? null } }
    })
    if (withShipping) catalog.shipping = await shippingState(db, candidates, qualifying, regionId!)
    return catalog
  }, { isolationLevel:'repeatable read', readOnly:true })
}

// Configuration only: no cart, provider call or delivery promise.
async function shippingState(db:any, eligible:Row[], qualifying:Map<string, string[]>, regionId:string) {
  const profiles = group(await batched(unique(eligible.map(variant => variant.product_id)), chunk =>
    db('product_shipping_profile').whereIn('product_id', chunk).whereNull('deleted_at').select('product_id', 'shipping_profile_id')),
  'product_id')
  const locations = unique([...qualifying.values()].flat())
  const sets = await bounded<Row>(db('location_fulfillment_set as l').join('fulfillment_set as f', 'f.id', 'l.fulfillment_set_id')
    .whereIn('l.stock_location_id', locations).whereNull('l.deleted_at').whereNull('f.deleted_at').where('f.type', 'shipping')
    .select('l.stock_location_id', 'f.id'))
  const zones = await bounded<Row>(db('service_zone').whereIn('fulfillment_set_id', unique(sets.map(set => set.id)))
    .whereNull('deleted_at').select('id', 'fulfillment_set_id'))
  const geo = group(await bounded<Row>(db('geo_zone').whereIn('service_zone_id', zones.map(zone => zone.id))
    .whereNull('deleted_at').select('service_zone_id', 'type', 'country_code')), 'service_zone_id')
  const options = await bounded<Row>(db('shipping_option').whereIn('service_zone_id', zones.map(zone => zone.id))
    .whereNull('deleted_at').select('id', 'price_type', 'service_zone_id', 'shipping_profile_id'))
  const optionIds = options.map(option => option.id)
  const rules = group(await bounded<Row>(db('shipping_option_rule').whereIn('shipping_option_id', optionIds)
    .whereNull('deleted_at').select('shipping_option_id', 'attribute', 'operator', 'value')), 'shipping_option_id')
  const priceLinks = await bounded<Row>(db('shipping_option_price_set as l').join('price_set as s', 's.id', 'l.price_set_id')
    .whereIn('l.shipping_option_id', optionIds).whereNull('l.deleted_at').whereNull('s.deleted_at')
    .select('l.shipping_option_id', 'l.price_set_id'))
  const prices = group(await bounded<Row>(db('price').whereIn('price_set_id', unique(priceLinks.map(link => link.price_set_id)))
    .whereNull('deleted_at').whereNull('price_list_id').where('currency_code', 'usd')
    .select('id', 'price_set_id', 'amount', 'min_quantity', 'max_quantity', 'price_list_id', 'rules_count')), 'price_set_id')
  const priceRules = group(await bounded<Row>(db('price_rule').whereIn('price_id', [...prices.values()].flat().map(price => price.id))
    .whereNull('deleted_at').select('price_id', 'attribute', 'operator', 'value')), 'price_id')
  const zoneSet = new Map(zones.map(zone => [zone.id, zone.fulfillment_set_id]))
  // Indexed per link, so options sharing a price set each keep its USD rows.
  const usdOf = new Map<string, Row[]>()
  for (const link of priceLinks) {
    usdOf.set(link.shipping_option_id, [...usdOf.get(link.shipping_option_id) ?? [], ...prices.get(link.price_set_id) ?? []])
  }

  // The store context offers options with enabled_in_store true and is_return false.
  const context:Record<string, string> = { enabled_in_store:'true', is_return:'false' }
  const evaluate = (rule:Row):boolean | null => {
    const expected = context[rule.attribute]
    const values = (Array.isArray(rule.value) ? rule.value : [rule.value]).map(ruleValue)
    if (rule.operator === 'eq') return values.length === 1 ? values[0] === expected : null
    if (rule.operator === 'ne') return values.length === 1 ? values[0] !== expected : null
    if (rule.operator === 'in') return values.includes(expected)
    if (rule.operator === 'nin') return !values.includes(expected)
    return null
  }
  const classified = new Map<string, 'positive' | 'indeterminate' | 'notUsd' | null>()
  const classify = (option:Row) => {
    if (!classified.has(option.id)) classified.set(option.id, classifyOnce(option))
    return classified.get(option.id)!
  }
  const classifyOnce = (option:Row):'positive' | 'indeterminate' | 'notUsd' | null => {
    const zonesHere = geo.get(option.service_zone_id) ?? []
    const phCountry = zonesHere.some(zone => zone.type === 'country' && zone.country_code === 'ph')
    if (!phCountry && !zonesHere.some(zone => zone.country_code === 'ph')) return null
    const optionRules = rules.get(option.id) ?? []
    const flags = optionRules.filter(rule => rule.attribute in context)
    const results = flags.map(evaluate)
    // A flag rule that certainly fails in the store context excludes the option (disabled or return).
    if (results.some(result => result === false)) return null
    const explicit = (attribute:string) => {
      const matching = flags.filter(rule => rule.attribute === attribute)
      return matching.length === 1 && matching[0].operator === 'eq' && evaluate(matching[0]) === true
    }
    const qualifying = option.price_type === 'flat' && phCountry && flags.length === optionRules.length &&
      explicit('enabled_in_store') && explicit('is_return')
    // Currency is judged only for an option that otherwise qualifies; anything else cannot be verified.
    if (!qualifying) return 'indeterminate'
    const usd = usdOf.get(option.id) ?? []
    if (!usd.length) return 'notUsd'
    return usd.some(price => unconditional(price, priceRules.get(price.id) ?? [], regionId)) ? 'positive' : 'indeterminate'
  }

  const found = new Set<string>()
  for (const variant of eligible) {
    const variantProfiles = profiles.get(variant.product_id) ?? []
    if (variantProfiles.length !== 1) continue
    const variantSets = new Set(sets.filter(set => qualifying.get(variant.id)!.includes(set.stock_location_id)).map(set => set.id))
    for (const option of options) {
      if (option.shipping_profile_id !== variantProfiles[0].shipping_profile_id) continue
      if (!variantSets.has(zoneSet.get(option.service_zone_id))) continue
      const result = classify(option)
      if (result) found.add(result)
    }
  }
  if (found.has('positive')) return { state:'done' as const, reason:null }
  if (found.has('indeterminate')) return { state:'unknown' as const, reason:'SHIPPING_UNVERIFIED' }
  return { state:'blocked' as const, reason:found.has('notUsd') ? 'SHIPPING_PRICE_NOT_USD' : 'SHIPPING_NONE_PH' }
}

const step = (id:StepId, reason:string | null, state:State = reason ? 'blocked' : 'done'):Step => ({ id, state, reason })

export function assemble(name:string | null, revision:number, catalog:Catalog):SetupView {
  const counts = { drafts:catalog.drafts, published:catalog.published, eligibleVariants:catalog.eligible }
  const steps = [
    step('identity', name ? null : 'NAME_REQUIRED'),
    step('region', catalog.regionOk ? null : 'REGION_NOT_PH_USD'),
    step('product', catalog.drafts + catalog.published ? null : 'PRODUCT_REQUIRED'),
    step('price', catalog.price),
    step('stock', catalog.price ? 'PRICE_REQUIRED' : catalog.stock),
    catalog.shipping ? step('shipping', catalog.shipping.reason, catalog.shipping.state) : step('shipping', 'STOCK_REQUIRED'),
    step('policy', 'POLICY_UNVERIFIED', 'unknown'),
    step('preview', 'PREVIEW_UNAVAILABLE', 'unavailable'),
    step('publish', 'PUBLISH_UNAVAILABLE', 'unavailable'),
  ]
  const view:SetupView = { version:1, status:'assigned', revision, publishedRevision:null, visibility:'unknown', canPublish:false, counts, steps }
  if (!consistent(view)) unavailable('inconsistent read')
  return view
}

// The contract's consistency rules; a contradiction is never published.
export function consistent(view:SetupView) {
  if (view.status !== 'assigned') return true
  const state = Object.fromEntries(view.steps.map(item => [item.id, item]))
  const done = (id:StepId) => state[id].state === 'done'
  const { drafts, published, eligibleVariants } = view.counts
  return view.steps.map(item => item.id).join() === stepIds.join() &&
    view.steps.every(item => (item.state === 'done') === (item.reason === null)) &&
    (drafts + published === 0) === !done('product') && !(published === 0 && done('price')) &&
    (done('region') || state.price.reason === 'REGION_NOT_PH_USD') &&
    (!done('price') || (done('region') && done('product'))) &&
    done('stock') === eligibleVariants > 0 && (!done('stock') || done('price')) && (!done('shipping') || done('stock'))
}

export async function readSetupView(container:MedusaContainer, applicantId:string):Promise<SetupView> {
  const before = await liveAssignment(container, applicantId)
  if (before.status !== 'assigned') return { version:1, status:before.status }
  const catalog = await readCatalog(container, before.row.store_id)
  // Recheck the exact assignment and draft after the commercial reads; never mix revisions.
  const after = await liveAssignment(container, applicantId)
  if (after.status !== 'assigned') return { version:1, status:after.status }
  if (after.row.store_id !== before.row.store_id || after.row.owner_id !== before.row.owner_id ||
      after.row.revision !== before.row.revision || after.row.name !== before.row.name) unavailable('draft changed during the read')
  return assemble(before.row.name, before.row.revision, catalog)
}
