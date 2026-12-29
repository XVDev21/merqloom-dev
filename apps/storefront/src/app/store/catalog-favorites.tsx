"use client"

// Device-local favourites: a list of store product handles kept in this browser only. No identity, no server, no order or account data.
// One provider holds the list and the filter for the catalog grid. Controls and cards read it, so products loaded later are handled.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import ActionIcon from "../components/action-icon"
import styles from "./catalog-actions.module.css"

// The same handle shape the cart action accepts, so a stored value can never point at anything the store would not sell.
const handle = /^[a-z0-9-]{1,128}$/
export const savedLimit = 200
export const storageKey = "merqloom.saved-products"
const changed = "merqloom:saved-products"

export function parseSaved(raw: string | null): string[] {
  if (!raw) return []
  let value: unknown
  try { value = JSON.parse(raw) } catch { return [] }
  if (!Array.isArray(value)) return []
  const kept: string[] = []
  for (const item of value) {
    if (typeof item === "string" && handle.test(item) && !kept.includes(item)) kept.push(item)
    if (kept.length === savedLimit) break
  }
  return kept
}

export function toggleSaved(list: string[], product: string): string[] {
  if (!handle.test(product)) return list
  return list.includes(product) ? list.filter(item => item !== product) : [...list, product].slice(0, savedLimit)
}

export function serializeSaved(list: string[]): string {
  return JSON.stringify(list)
}

// The saved filter shows only the cards on this page that are saved, in page order. It is never presented as the full saved list.
export function visibleCards(page: string[], saved: string[], active: boolean): string[] {
  return active ? page.filter(item => saved.includes(item)) : page
}

// Storage can be refused (private mode, quota, disabled). Then the toggle still works for this page view and nothing breaks.
function readSaved(): string[] {
  try { return parseSaved(window.localStorage.getItem(storageKey)) } catch { return [] }
}

function writeSaved(list: string[]) {
  try { window.localStorage.setItem(storageKey, serializeSaved(list)) } catch { /* not kept after this view */ }
  window.dispatchEvent(new Event(changed))
}

type SavedState = { saved: string[]; ready: boolean; active: boolean; setActive: (on: boolean) => void }
const SavedContext = createContext<SavedState>({ saved: [], ready: false, active: false, setActive: () => {} })

// The filter resets on a new page load, so it never hides products the shopper has not asked to see on this view.
export function SavedProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [active, setActive] = useState(false)
  useEffect(() => {
    const refresh = () => setSaved(readSaved())
    refresh()
    setReady(true)
    window.addEventListener(changed, refresh)
    window.addEventListener("storage", refresh)
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) refresh() }
    window.addEventListener("pageshow", onPageShow)
    return () => {
      window.removeEventListener(changed, refresh)
      window.removeEventListener("storage", refresh)
      window.removeEventListener("pageshow", onPageShow)
    }
  }, [])
  return <SavedContext.Provider value={{ saved, ready, active, setActive }}>{children}</SavedContext.Provider>
}

// Each card is a list item that the filter can hide. Hidden items leave no blank grid slot.
export function SavedSlot({ handle: product, children }: { handle: string; children: ReactNode }) {
  const { saved, active } = useContext(SavedContext)
  const hidden = visibleCards([product], saved, active).length === 0
  return <li data-handle={product} hidden={hidden}>{children}</li>
}

// Rendered only once it can work: without script there is no dead control.
export function FavoriteButton({ handle: product, title }: { handle: string; title: string }) {
  const { saved, ready } = useContext(SavedContext)
  if (!ready) return null
  const on = saved.includes(product)
  return <button type="button" className={styles.favorite} aria-pressed={on} aria-label={`Save ${title}`}
    onClick={() => writeSaved(toggleSaved(saved, product))}>
    {/* The visible word stays "Save"; the pressed state and the filled heart carry the change, so the name starts with what is seen. */}
    <ActionIcon name={on ? "heart-filled" : "heart"} />Save
  </button>
}

// `pageHandles` is the products on this page, from the server. The count announces the filtered number, not the page total alone.
export function SavedFilter({ pageHandles }: { pageHandles: string[] }) {
  const { saved, ready, active, setActive } = useContext(SavedContext)
  if (!ready) return null
  const shown = visibleCards(pageHandles, saved, active)
  return <>
    <button type="button" className={styles.savedFilter} aria-pressed={active} onClick={() => setActive(!active)}>
      <ActionIcon name="heart" />Saved on this page
    </button>
    {/* The live region exists as soon as the list is ready and only its text changes, so screen readers announce the change. */}
    <p className={active && shown.length === 0 ? styles.savedEmpty : styles.savedCount} role="status">
      {!active ? "" : shown.length === 0
        ? "No products on this page are saved. Turn the filter off to see every product."
        : `Showing ${shown.length} of ${pageHandles.length} products on this page.`}
    </p>
  </>
}
