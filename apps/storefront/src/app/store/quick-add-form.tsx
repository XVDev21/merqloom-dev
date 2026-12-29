"use client"

// The quick-add form. It disables its button on submit so a double click cannot send two adds; it re-enables when a page is restored from history.
import { useEffect, useState, type ReactNode } from "react"
import styles from "./catalog-actions.module.css"

export default function QuickAddForm({ handle, variantId, title, icon }: { handle: string; variantId: string; title: string; icon: ReactNode }) {
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setBusy(false) }
    window.addEventListener("pageshow", onPageShow)
    return () => window.removeEventListener("pageshow", onPageShow)
  }, [])
  return <form action="/store/cart/action" method="post" onSubmit={() => setBusy(true)}>
    <input type="hidden" name="action" value="add" />
    <input type="hidden" name="handle" value={handle} />
    <input type="hidden" name="variant_id" value={variantId} />
    <input type="hidden" name="quantity" value="1" />
    {/* The accessible name starts with the visible words, so a voice user says what the sighted user sees. */}
    <button type="submit" className={styles.quickAdd} disabled={busy} aria-label={busy ? `Adding ${title} to cart…` : `Add to cart, ${title}`}>
      {icon}{busy ? "Adding…" : "Add to cart"}
    </button>
  </form>
}
