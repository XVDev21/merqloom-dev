import "server-only"

import type { StoreCollection, StoreProduct, StoreProductVariant, StoreRegion } from "@medusajs/types"
import { checkoutCurrency, money, selectPhilippineRegion } from "./cart-native"
import { supplierProofKey } from "./supplier-config"

export type SearchParams = Record<string, string | string[] | undefined>
export type CatalogFilters = { q: string; collection: string; page: number }

export type Variant = Pick<StoreProductVariant, "id" | "title" | "sku" | "inventory_quantity" | "manage_inventory"> & {
  calculated_price?: { currency_code: string; calculated_amount: number } | null
  options?: { value: string }[]
}

export type Product = Pick<StoreProduct, "id" | "title" | "handle" | "description" | "material" | "length" | "width" | "height" | "metadata"> & {
  variants?: Variant[]
  collection?: Collection | null
}

type Collection = Pick<StoreCollection, "id" | "title" | "handle">
const pageSize = 12
const maxCollections = 100
const listFields = "id,title,handle,description,metadata,collection.id,collection.handle,collection.title"
const priceFields = ",variants.id,variants.title,variants.manage_inventory,variants.inventory_quantity,*variants.calculated_price"
const detailFields = listFields + ",material,length,width,height,variants.id,variants.title,variants.sku,variants.manage_inventory,variants.inventory_quantity,variants.options.value,*variants.calculated_price"

async function storeRequest<T>(resource: string, params: Record<string, string>, key = process.env.MEDUSA_PUBLISHABLE_KEY ?? ""): Promise<T> {
  const url = new URL("/store/" + resource, process.env.MEDUSA_BACKEND_URL)
  url.search = new URLSearchParams(params).toString()
  const response = await fetch(url, {
    headers: { "x-publishable-api-key": key },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok) throw new Error(`Store API ${resource} returned ${response.status}`)
  return response.json() as Promise<T>
}

async function lookupProduct<T extends Pick<Product, "handle">>(
  params: Record<string, string>, key?: string,
): Promise<T | undefined> {
  const { products, count } = await storeRequest<{ products: T[]; count: number }>("products", params, key)
  if (!Array.isArray(products) || count !== products.length || products.length > 1 ||
      (products.length === 1 && products[0]?.handle !== params.handle)) {
    throw new Error("Unexpected Store product lookup response")
  }
  return products[0]
}

export async function hasPublishedProduct(handle: string) {
  return Boolean(await lookupProduct({ handle, fields: "handle", limit: "1" }))
}

export function readFilters(params: SearchParams): CatalogFilters {
  const page = typeof params.page === "string" ? Number(params.page) : 1
  return {
    q: typeof params.q === "string" ? params.q.trim().slice(0, 100) : "",
    collection: typeof params.collection === "string" ? params.collection.slice(0, 128) : "",
    page: Number.isSafeInteger(page) && page > 1 && page <= 10_000 ? page : 1,
  }
}

export function catalogHref(filters: CatalogFilters, suffix = "", variant?: string) {
  const query = new URLSearchParams()
  if (filters.q) query.set("q", filters.q)
  if (filters.collection) query.set("collection", filters.collection)
  if (filters.page > 1) query.set("page", String(filters.page))
  if (variant) query.set("variant", variant)
  return "/store" + suffix + (query.size ? `?${query}` : "")
}

export async function getCatalog(filters: CatalogFilters) {
  const [{ collections }, region] = await Promise.all([
    storeRequest<{ collections: Collection[] }>("collections", {
      fields: "id,title,handle",
      limit: String(maxCollections),
      order: "title",
    }),
    getPhilippineRegion().catch(() => null),
  ])
  const collection = collections.find(item => item.handle === filters.collection)
  if (filters.collection && !collection) {
    return { collections, invalidCollection: true, products: [], count: 0, pageSize }
  }
  const { products, count } = await storeRequest<{ products: Product[]; count: number }>("products", {
    fields: listFields + (region ? priceFields : ""),
    ...(region && { region_id: region.id }),
    limit: String(pageSize),
    offset: String((filters.page - 1) * pageSize),
    order: "handle",
    ...(filters.q && { q: filters.q }),
    ...(collection && { "collection_id[]": collection.id }),
  })
  return { collections, invalidCollection: false, products, count, pageSize }
}

async function getPhilippineRegion() {
  const currency = checkoutCurrency()
  const { regions } = await storeRequest<{ regions: StoreRegion[] }>("regions", {
    fields: "id,currency_code,*countries",
    currency_code: currency,
  })
  return selectPhilippineRegion(regions, currency)
}

export async function getProduct(handle: string) {
  const region = await getPhilippineRegion()
  const params = {
    handle,
    fields: detailFields,
    region_id: region.id,
    limit: "1",
  }
  const product = await lookupProduct<Product>(params)
  const proofKey = supplierProofKey()
  if (proofKey && product?.metadata?.source === 'supplier' && product.metadata.synthetic === true) {
    const scoped = await lookupProduct<Product>(params, proofKey)
    if (scoped?.id === product.id) return scoped
  }
  return product
}

function priceInCurrency(variant: Variant, currency: ReturnType<typeof checkoutCurrency>) {
  const price = variant.calculated_price
  return price?.currency_code === currency && Number.isFinite(price.calculated_amount) ? price.calculated_amount : null
}

export function demoPrice(variant: Variant) {
  const currency = checkoutCurrency()
  const amount = priceInCurrency(variant, currency)
  return amount === null ? null : money(amount, currency)
}

export function catalogPrice(product: Product) {
  const variants = product.variants ?? []
  const currency = checkoutCurrency()
  const amounts = variants.map(variant => priceInCurrency(variant, currency)).filter(amount => amount !== null)
  if (!amounts.length || amounts.length !== variants.length) return null
  const lowest = Math.min(...amounts)
  return `${amounts.length > 1 ? "From " : ""}${money(lowest, currency)}`
}

export function fulfillmentSource(product: Product) {
  if (product.metadata?.source === "direct") return "Merchant stock"
  if (product.metadata?.source === "supplier") return supplierProofKey() && product.metadata.synthetic === true ? "Check supplier availability" : "Unavailable to order"
  return "Fulfillment source unavailable"
}

export function isSupplierProofProduct(product?: Product) {
  return product?.metadata?.source === 'supplier' && product.metadata.synthetic === true && Boolean(supplierProofKey())
}
