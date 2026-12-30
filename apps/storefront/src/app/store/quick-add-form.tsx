"use client"

// The quick-add form. It adds in place (add-to-cart.tsx), which refuses a second send while the first is waiting.
import type { ReactNode } from "react"
import { useCartAdd } from "./add-to-cart"
import styles from "./catalog-actions.module.css"

export default function QuickAddForm({ handle, variantId, title, icon }: { handle: string; variantId: string; title: string; icon: ReactNode }) {
  const add = useCartAdd(title)
  return <>
    <form action="/store/cart/action" method="post" onSubmit={add.onSubmit}>
      <input type="hidden" name="action" value="add" />
      <input type="hidden" name="handle" value={handle} />
      <input type="hidden" name="variant_id" value={variantId} />
      <input type="hidden" name="quantity" value="1" />
      {/* The accessible name starts with the visible words, so a voice user says what the sighted user sees. */}
      <button type="submit" className={styles.quickAdd} aria-disabled={add.busy || undefined} aria-label={add.busy ? `Adding ${title} to cart…` : `Add to cart, ${title}`}>
        {icon}{add.busy ? "Adding…" : "Add to cart"}
      </button>
    </form>
    {add.toast}
  </>
}
