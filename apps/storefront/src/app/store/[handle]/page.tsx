import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { catalogHref, demoPrice, fulfillmentSource, getProduct, readFilters, type CatalogFilters, type SearchParams, type Variant } from "../catalog"
import TrayGallery from "../tray-gallery"
import ProductImage from "../product-image"
import PendingButton from "../pending-button"
import StoreState from "../store-state"
import styles from "../store.module.css"
import NavigationPending from "../navigation-pending"

const inspectionPurpose: Record<string, string> = {
  "desk-tray": "Inspect the depth of the tray and its raised rim.",
  "organizer-pouch": "Inspect the zipper and pouch closure.",
  "cable-keeper": "Inspect the shape and spacing of the cable grooves.",
  "felt-desk-mat": "Inspect the mat’s edge profile.",
  "pen-rest": "Inspect the pen groove.",
  "monitor-riser": "Inspect the clearance between the supports.",
}

export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }): Promise<Metadata> {
  const { handle } = await params
  const product = await getProduct(handle).catch(() => null)
  return {
    title: `${product?.title ?? "Product details"} | Merqloom Store`,
    description: "Compare finishes, prices and availability in the Merqloom Store.",
  }
}
export const dynamic = "force-dynamic"

export default async function ProductPage({ params, searchParams }: {
  params: Promise<{ handle: string }>; searchParams: Promise<SearchParams>
}) {
  const [{ handle }, search] = await Promise.all([params, searchParams])
  const filters = readFilters(search)
  const requested = typeof search.variant === "string" ? search.variant.slice(0, 128) : undefined
  const ambiguous = Array.isArray(search.variant)
  return <div className={styles.browse}><ProductDetails handle={handle} filters={filters} requested={requested} ambiguous={ambiguous} /></div>
}

function availability(variant: Variant, supplier: boolean) {
  if (supplier) return "Unavailable to order"
  if (!variant.manage_inventory || typeof variant.inventory_quantity !== "number") {
    return "Stock information unavailable"
  }
  if (variant.inventory_quantity <= 0) return "Out of stock"
  return `${variant.inventory_quantity} in stock`
}

async function ProductDetails({ handle, filters, requested, ambiguous }: {
  handle: string; filters: CatalogFilters; requested?: string; ambiguous: boolean
}) {
  const suffix = "/" + encodeURIComponent(handle)
  const product = await getProduct(handle).catch(() => null)
  if (product === null) return <StoreState title="Product details are temporarily unavailable"
    message="The product could not be loaded." href={catalogHref(filters, suffix, requested)} label="Retry product" />
  if (!product || product.handle !== handle) notFound()

  const variants = [...(product.variants ?? [])].sort((a, b) => (a.title ?? "").localeCompare(b.title ?? "") || a.id.localeCompare(b.id))
  const selected = ambiguous ? undefined : requested === undefined ? variants[0] : variants.find(variant => variant.id === requested)
  const supplier = product.metadata?.source === "supplier"
  const description = product.description?.replace(/^Fictional\s+/i, "")
    .replace(/\s*Supplier fulfillment is planned\.\s*$/i, "")
  const price = selected ? demoPrice(selected) : null
  const dimensions = [product.length, product.width, product.height].every(value => typeof value === "number" && value > 0)
    ? `${product.length} × ${product.width} × ${product.height} mm`
    : null

  const trayStudy = process.env.MERQLOOM_TRAY_STUDY === "true" && handle === "desk-tray" && selected
  const finish = selected?.sku === "MQ-DIRECT-TRAY-WALNUT" ? "walnut" : "natural"

  return <>
    <div className={styles.breadcrumb}><Link href={catalogHref(filters)}>Back to catalog</Link>
      {product.collection && <Link href={catalogHref({ q: "", collection: product.collection.handle, page: 1 })}>{product.collection.title}</Link>}
    </div>
    <article className={styles.detail}>
      <figure className={styles.detailMedia}>
        {trayStudy ? <TrayGallery key={finish} finish={finish}>
          <ProductImage handle={product.handle} sku={selected?.sku} detail />
        </TrayGallery> : <ProductImage handle={product.handle} sku={selected?.sku} detail />}
        {inspectionPurpose[handle] && <figcaption className={styles.inspection}>
          {!trayStudy && <button type="button" disabled title="3D model unavailable">View in 3D</button>}
          <span>{inspectionPurpose[handle]}</span>
          {trayStudy && <a href={`/review/desk-tray-3d/tray-${finish}-side.webp`}>View side angle</a>}
        </figcaption>}
      </figure>
      <div className={styles.specs}>
        <h1>{product.title}</h1>
        {selected ? <div className={styles.stock} role="status">
          <p className={styles.price}>{price ?? "Price unavailable"}</p>
          <p>{availability(selected, supplier)}</p>
        </div> : <p className={styles.stock} role="status">{variants.length
          ? "This finish is unavailable. Choose a listed finish to see its price and stock."
          : "No finishes are available for this product."}</p>}
        {variants.length > 0 && <div className={styles.selection}>
          <h2 id="finish-options">Choose a finish</h2>
          <div className={styles.variants} role="group" aria-labelledby="finish-options">
            {variants.map((variant, index) => {
              const label = variant.options?.[0]?.value ?? variant.title ?? `Finish ${index + 1}`
              return <Link key={variant.id}
                href={catalogHref(filters, suffix, variant.id)} scroll={false} prefetch={false}
                aria-label={label} aria-current={selected?.id === variant.id ? "true" : undefined}>
                {label}
                <NavigationPending label="Loading finish…" />
              </Link>
            })}
          </div>
        </div>}
        {selected && !supplier && product.metadata?.source === "direct" && selected.manage_inventory &&
          typeof selected.inventory_quantity === "number" && selected.inventory_quantity > 0 && price &&
          <form className={styles.addToCart} action="/store/cart/action" method="post">
            <input type="hidden" name="action" value="add" />
            <input type="hidden" name="handle" value={product.handle} />
            <input type="hidden" name="variant_id" value={selected.id} />
            <label>Quantity <input type="number" name="quantity" min="1" max={selected.inventory_quantity} step="1" defaultValue="1" required /></label>
            <PendingButton pending="Adding…">Add {selected.title} to cart</PendingButton>
          </form>}

        <section className={styles.productDetails}>
          <h2>Details</h2>
          {description && <p>{description}</p>}
          <dl className={styles.facts}>
            {dimensions && <div><dt>Dimensions</dt><dd>{dimensions}</dd></div>}
            {product.material && <div><dt>Material</dt><dd>{product.material}</dd></div>}
            {!supplier && <div><dt>Fulfillment</dt><dd>{fulfillmentSource(product)}</dd></div>}
          </dl>
        </section>
      </div>
    </article>
  </>
}
