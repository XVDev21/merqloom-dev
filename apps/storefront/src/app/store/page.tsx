import type { Metadata } from "next"
import Form from "next/form"
import Link from "next/link"
import { catalogHref, catalogPrice, fulfillmentSource, getCatalog, readFilters, type CatalogFilters, type SearchParams } from "./catalog"
import ProductImage from "./product-image"
import NavigationPending from "./navigation-pending"
import StoreState from "./store-state"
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
  const results = await getCatalog(filters).catch(() => null)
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
    <div className={styles.catalogIntro}>
      <h1>Desk accessories</h1>
      <p>Orders are simulated. No charges or deliveries.</p>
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
        <button type="submit">Apply filters</button>
      </Form>
    </div>
    {applied.length > 0 && <p className={styles.applied}><strong>Applied filters:</strong> {applied.join(" · ")} · <Link href="/store">Clear filters</Link></p>}
    {cards.some(card => !card.price) && <p className={styles.priceNotice} role="status">
      Some prices are unavailable. <a href={catalogHref(filters)}>Retry prices</a>
    </p>}
    {products.length ? <>
      <ul className={styles.grid}>
        {cards.map(({ product, price }, index) => <li key={product.id}>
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
          </article>
        </li>)}
      </ul>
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
  </>
}
