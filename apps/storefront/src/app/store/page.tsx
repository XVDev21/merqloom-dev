import ActionIcon from '../components/action-icon'
import type { Metadata } from "next"
import Image from "next/image"
import Form from "next/form"
import Link from "next/link"
import { catalogHref, catalogPrice, fulfillmentSource, getCatalog, readFilters, type CatalogFilters, type SearchParams } from "./catalog"
import ShopIntroduction from "./shop-introduction"
import { readShopIdentity } from "./shop-identity"
import ProductImage from "./product-image"
import NavigationPending from "./navigation-pending"
import TestModeNotice from './test-mode-notice'
import StoreState from "./store-state"
import { CatalogActions, quickAdd } from "./catalog-actions"
import { SavedFilter, SavedProvider, SavedSlot } from "./catalog-favorites"
import { checkoutCurrency } from "./cart-native"
import styles from "./store.module.css"

export const metadata: Metadata = {
  title: "Desk accessories | Merqloom Store",
  description: "Browse desk accessories and compare finishes and prices in the Merqloom Store.",
}
export const dynamic = "force-dynamic"

export default async function Catalog({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const filters = readFilters(await searchParams)
  return <div className={styles.browse}><CatalogResults filters={filters} /></div>
}

async function CatalogResults({ filters }: { filters: CatalogFilters }) {
  const [results, presentation] = await Promise.all([
    getCatalog(filters).catch(() => null),
    readShopIdentity(),
  ])
  if (!results) return <StoreState title="The Store is temporarily unavailable"
    message="Products could not be loaded." href={catalogHref(filters)} label="Retry catalog" />

  const { collections, products, count, pageSize, invalidCollection } = results
  const cards = products.map(product => ({ product, price: catalogPrice(product) }))
  const applied = [
    filters.q && `Search: ${filters.q}`,
    filters.collection && `Collection: ${collections.find(item => item.handle === filters.collection)?.title ?? filters.collection}`,
    filters.page > 1 && `Page ${filters.page}`,
  ].filter(Boolean)
  const emptyTitle = invalidCollection ? "Collection unavailable" : count ? "Page unavailable"
    : filters.q || filters.collection ? "No products match" : "The catalog is empty"
  return <>
    {presentation && <ShopIntroduction presentation={presentation} />}
    {!applied.length && products.some(product => product.handle === "desk-tray") && <section className={styles.shopFeature} aria-label="Featured desk tray">
      <div><p className={styles.collectionLabel}>The desk collection</p><h2>A place for the things you reach for.</h2>
        <p>Keys, pens, loose change. Give the small things a home in Natural or Walnut.</p>
        <Link href="/store/desk-tray">Explore the desk tray <span aria-hidden="true">↗</span></Link>
        <a href="#catalog">Browse all products</a>
      </div>
      <Image src="/studio/concept-visualization.webp" alt="A natural wood tray beside a canvas organizer in window light" width={960} height={720} priority />
    </section>}
    <div className={styles.catalogIntro} id="catalog">
      <h1>Desk accessories</h1>
      <p>Choose your items, then sign in to review your cart.</p>
      <TestModeNotice />
    </div>
    <div className={styles.filterBar}>
      <p role="status">{count} {count === 1 ? "product" : "products"}</p>
      <details className={styles.mobileFilters}><summary aria-controls="product-filters">Filter products</summary></details>
    </div>
    <div className={styles.filterFields} id="product-filters">
      <Form action="/store" className={styles.filters} role="search" key={catalogHref(filters)}>
        <label>Search products
          <input name="q" type="search" defaultValue={filters.q} maxLength={100} placeholder="Try desk tray" />
        </label>
        <label>Collection
          <select name="collection" defaultValue={invalidCollection ? "" : filters.collection}>
            <option value="">All products</option>
            {collections.map(collection => <option key={collection.id} value={collection.handle}>{collection.title}</option>)}
          </select>
        </label>
        <button type="submit"><ActionIcon name="filter"/>Apply filters</button>
      </Form>
    </div>
    {applied.length > 0 && <p className={styles.applied}><strong>Applied filters:</strong> {applied.join(" · ")} · <Link href="/store">Clear filters</Link></p>}
    {cards.some(card => !card.price) && <p className={styles.priceNotice} role="status">
      Some prices are unavailable. <a href={catalogHref(filters)}>Retry prices</a>
    </p>}
    {products.length ? <>
      <SavedProvider>
      <SavedFilter pageHandles={products.map(product => product.handle)} />
      <ul className={styles.grid}>
        {cards.map(({ product, price }, index) => <SavedSlot key={product.id} handle={product.handle}>
          <article className={styles.productCard}>
            <Link className={styles.productLink} aria-labelledby={`product-${product.id}`} aria-describedby={product.metadata?.source === "supplier" ? `price-${product.id} source-${product.id}` : `price-${product.id}`} href={catalogHref(filters, "/" + encodeURIComponent(product.handle))}>
              <ProductImage handle={product.handle} eager={index === 0} />
              <div className={styles.cardInfo}>
                <h2 id={`product-${product.id}`}>{product.title}</h2>
                <p id={`price-${product.id}`} className={styles.cardPrice}>{price ?? "Price unavailable"}</p>
              </div>
              <NavigationPending label="Loading product…" />
            </Link>
            {product.metadata?.source === "supplier" && <p id={`source-${product.id}`} className={styles.cardSource}>{fulfillmentSource(product)}</p>}
            <CatalogActions product={{ handle: product.handle, title: product.title }} decision={quickAdd(product, checkoutCurrency())} chooseHref={catalogHref(filters, "/" + encodeURIComponent(product.handle))} />
          </article>
        </SavedSlot>)}
      </ul>
      </SavedProvider>
      {count > pageSize && <nav className={styles.pagination} aria-label="Catalog pages">
        {filters.page > 1 && <Link href={catalogHref({ ...filters, page: filters.page - 1 })}>Previous page</Link>}
        <span>Page {filters.page} of {Math.ceil(count / pageSize)}</span>
        {filters.page < Math.min(10_000, Math.ceil(count / pageSize)) &&
          <Link href={catalogHref({ ...filters, page: filters.page + 1 })}>Next page</Link>}
      </nav>}
    </> : <div className={styles.empty} role="status">
      <h2>{emptyTitle}</h2>
      <p>{filters.q || filters.collection || filters.page > 1
        ? "Clear the filters or try a different search."
        : "Check back when products are available."}</p>
      {filters.q || filters.collection || filters.page > 1
        ? <Link href="/store">Browse all products</Link>
        : <a href={catalogHref(filters)}>Reload catalog</a>}
    </div>}
    {!applied.length && products.some(product => product.handle === "felt-desk-mat") && <aside className={styles.materialStory}>
      <Image src="/catalog/felt-desk-mat.webp" alt="Felt mat with a low profile and rounded corners" width={960} height={720} />
      <div><h2>Start with the surface.</h2><p>Lay out a place for your keyboard and mouse, then add a tray for the small things that tend to wander.</p>
        <Link href="/store/felt-desk-mat">View the felt desk mat</Link>
      </div>
    </aside>}
  </>
}
