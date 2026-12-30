"use client"

// Device-local favourites: a list of store product handles kept in this browser only. No identity, no server, no order or account data.
// One provider owns the list and the filter for the catalog grid. Storage is best effort: a refused write never undoes a toggle.
import { createContext, useContext, useEffect, useState, type ReactNode } from "react"
import ActionIcon from "../components/action-icon"
import styles from "./catalog-actions.module.css"

// The same handle shape the cart action accepts, so a stored value can never point at anything the store would not sell.
const handle = /^[a-z0-9-]{1,128}$/
export const savedLimit = 200
export const storageKey = "merqloom.saved-products"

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

// The new list for this view, always. The write is attempted afterwards and any failure is ignored, so the view never reverts.
export function nextSavedState(current: string[], product: string, write: (value: string) => void): string[] {
  const next = toggleSaved(current, product)
  try { write(serializeSaved(next)) } catch { /* storage refused: the list still changes for this page view */ }
  return next
}

// The saved filter shows only the cards on this page that are saved, in page order. It is never presented as the full saved list.
export function visibleCards(page: string[], saved: string[], active: boolean): string[] {
  return active ? page.filter(item => saved.includes(item)) : page
}

function readSaved(): string[] {
  try { return parseSaved(window.localStorage.getItem(storageKey)) } catch { return [] }
}

function writeStored(value: string) {
  window.localStorage.setItem(storageKey, value)
}

const hiddenUntilReady = { visibility: "hidden" } as const

type SavedState = { saved: string[]; ready: boolean; active: boolean; setActive: (on: boolean) => void; toggle: (product: string) => void }
const SavedContext = createContext<SavedState>({ saved: [], ready: false, active: false, setActive: () => {}, toggle: () => {} })

// The filter resets on a new page load, so it never hides products the shopper has not asked to see on this view.
export function SavedProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [active, setActive] = useState(false)
  useEffect(() => {
    // The first read runs after the effect, so the server and first client render stay the same.
    let live = true
    queueMicrotask(() => { if (live) { setSaved(readSaved()); setReady(true) } })
    // Other tabs change storage; this tab's own toggles are held by the state above, not reloaded from storage.
    const onStorage = () => setSaved(readSaved())
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) setSaved(readSaved()) }
    window.addEventListener("storage", onStorage)
    window.addEventListener("pageshow", onPageShow)
    return () => {
      live = false
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("pageshow", onPageShow)
    }
  }, [])
  const toggle = (product: string) => setSaved(current => nextSavedState(current, product, writeStored))
  return <SavedContext.Provider value={{ saved, ready, active, setActive, toggle }}>{children}</SavedContext.Provider>
}

// Each card is a list item that the filter can hide. Hidden items leave no blank grid slot.
export function SavedSlot({ handle: product, children }: { handle: string; children: ReactNode }) {
  const { saved, active } = useContext(SavedContext)
  const hidden = visibleCards([product], saved, active).length === 0
  return <li data-handle={product} hidden={hidden}>{children}</li>
}

// Hidden until the list is read, so no visible control is dead if scripts fail. Hidden keeps its place: no layout jump.
// Without script the stylesheet removes it (scripting: none), and it never receives focus while hidden.
export function FavoriteButton({ handle: product, title }: { handle: string; title: string }) {
  const { saved, ready, toggle } = useContext(SavedContext)
  const on = saved.includes(product)
  return <button type="button" className={styles.favorite} aria-pressed={on} style={ready ? undefined : hiddenUntilReady} aria-label={`Save ${title}`}
    onClick={() => toggle(product)}>
    {/* The visible word stays "Save"; the pressed state and the filled heart carry the change, so the name starts with what is seen. */}
    <ActionIcon name={on ? "heart-filled" : "heart"} />Save
  </button>
}

// `pageHandles` is the products on this page, from the server. The count announces the filtered number, not the page total alone.
export function SavedFilter({ pageHandles }: { pageHandles: string[] }) {
  const { saved, ready, active, setActive } = useContext(SavedContext)
  const shown = visibleCards(pageHandles, saved, active)
  return <>
    <button type="button" className={styles.savedFilter} aria-pressed={active} style={ready ? undefined : hiddenUntilReady} onClick={() => setActive(!active)}>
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
