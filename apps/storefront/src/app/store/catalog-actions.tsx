import Link from "next/link"
import ActionIcon from "../components/action-icon"
import { FavoriteButton } from "./catalog-favorites"
import QuickAddForm from "./quick-add-form"
import styles from "./catalog-actions.module.css"

// Quick add, decided from the list data only, with the same rules as the product page and the cart action route.
// The stock count never leaves the server: a card receives an outcome, and at most the one variant id to add.
type Price = { currency_code: string; calculated_amount: number } | null | undefined
export type ListVariant = { id: string; title?: string | null; manage_inventory?: boolean | null; inventory_quantity?: unknown; calculated_price?: Price }
export type ListProduct = { handle: string; metadata?: Record<string, unknown> | null; variants?: ListVariant[] }
export type QuickAdd = { mode: "add"; variantId: string } | { mode: "choose" } | { mode: "none" }

function priced(variant: ListVariant, currency: string) {
  const price = variant.calculated_price
  return price?.currency_code === currency && Number.isFinite(price.calculated_amount)
}

export function quickAdd(product: ListProduct, currency: string): QuickAdd {
  // A supplier product needs a verified buyer to add, which the list does not carry: it links to the product page instead.
  if (product.metadata?.source !== "direct") return { mode: "none" }
  const variants = product.variants ?? []
  if (variants.length > 1) return { mode: "choose" }
  const [variant] = variants
  if (!variant) return { mode: "none" }
  const stock = variant.inventory_quantity
  const available = variant.manage_inventory === true && typeof stock === "number" && stock > 0 && priced(variant, currency)
  return available ? { mode: "add", variantId: variant.id } : { mode: "none" }
}

// `chooseHref` keeps the catalog's filter context, the same href the card link uses.
export function CatalogActions({ product, decision, chooseHref }: { product: { handle: string; title: string }; decision: QuickAdd; chooseHref: string }) {
  const title = product.title
  return <div className={styles.actions}>
    {decision.mode === "add" && <QuickAddForm handle={product.handle} variantId={decision.variantId} title={title}>
      <ActionIcon name="add-to-cart" />Add to cart
    </QuickAddForm>}
    {decision.mode === "choose" && <Link className={styles.choose} href={chooseHref} aria-label={`Choose finish, ${title}`}>
      <ActionIcon name="options" />Choose finish
    </Link>}
    <FavoriteButton handle={product.handle} title={title} />
  </div>
}
