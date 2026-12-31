"use client"

// Saved products: signed out, a list of store product handles kept in this browser only; signed in, the same list kept on the
// account through /store/account/saved (B1), merged once from this device and then cleared here. No order data.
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

// Where the list lives. Signed out it is this device; signed in it is the account and follows it (MILESTONE-B-STANDARDS.md section 4).
export type SavedMode = "device" | "account"
export const savedEndpoint = "/store/account/saved"
export const modeLabel = (mode: SavedMode) => mode === "account" ? "Saved to your account." : "Saved on this device."

// The first request: the device list is merged into the account once, or the account list is read when the device has none.
export function firstRequest(device: string[]) {
  return device.length ? { action: "merge", handles: device } : { action: "read" }
}
// The request for one toggle on the account list.
export function toggleRequest(current: string[], product: string) {
  return current.includes(product) ? { action: "remove", handle: product } : { action: "merge", handles: [product] }
}
// A clean saved list from the account answer, or null when the answer is not one.
export function accountList(body: unknown): string[] | null {
  const value = (body as { saved?: unknown } | null)?.saved
  return Array.isArray(value) && value.every(item => typeof item === "string" && handle.test(item)) ? value.slice(0, savedLimit) : null
}

async function post(body: object): Promise<string[] | null> {
  try {
    const response = await fetch(savedEndpoint, { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    return response.ok ? accountList(await response.json()) : null
  } catch { return null }
}

type SavedState = { saved: string[]; ready: boolean; mode: SavedMode; active: boolean; setActive: (on: boolean) => void; toggle: (product: string) => void }
const SavedContext = createContext<SavedState>({ saved: [], ready: false, mode: "device", active: false, setActive: () => {}, toggle: () => {} })

// The filter resets on a new page load, so it never hides products the shopper has not asked to see on this view.
export function SavedProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [active, setActive] = useState(false)
  const [mode, setMode] = useState<SavedMode>("device")
  useEffect(() => {
    // The first read runs after the effect, so the server and first client render stay the same.
    let live = true
    let account = false
    queueMicrotask(() => {
      if (!live) return
      const device = readSaved()
      setSaved(device); setReady(true)
      // Signed in: the device list joins the account once and is then cleared, so a shared device keeps nothing of this buyer.
      // Signed out, or the account list unavailable: the list stays on this device, as before.
      void post(firstRequest(device)).then(list => {
        if (!live || !list) return
        account = true
        try { window.localStorage.removeItem(storageKey) } catch { /* nothing kept to clear */ }
        setSaved(list); setMode("account")
      })
    })
    // Other tabs change storage; this tab's own toggles are held by the state above, not reloaded from storage.
    const onStorage = () => { if (!account) setSaved(readSaved()) }
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted && !account) setSaved(readSaved()) }
    window.addEventListener("storage", onStorage)
    window.addEventListener("pageshow", onPageShow)
    return () => {
      live = false
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("pageshow", onPageShow)
    }
  }, [])
  const toggle = (product: string) => {
    if (mode === "device") return setSaved(current => nextSavedState(current, product, writeStored))
    // The account list changes at once on this page; if the account refuses, the page goes back to what the account holds.
    const before = saved
    setSaved(toggleSaved(before, product))
    void post(toggleRequest(before, product)).then(list => setSaved(list ?? before))
  }
  return <SavedContext.Provider value={{ saved, ready, mode, active, setActive, toggle }}>{children}</SavedContext.Provider>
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
  const { saved, ready, mode, active, setActive } = useContext(SavedContext)
  const shown = visibleCards(pageHandles, saved, active)
  return <>
    <button type="button" className={styles.savedFilter} aria-pressed={active} style={ready ? undefined : hiddenUntilReady} onClick={() => setActive(!active)}>
      <ActionIcon name="heart" />Saved on this page
    </button>
    {/* The live region exists as soon as the list is ready and only its text changes, so screen readers announce the change. */}
    <p className={active && shown.length === 0 ? styles.savedEmpty : styles.savedCount} role="status">
      {!active ? "" : shown.length === 0
        ? `No products on this page are saved. Turn the filter off to see every product. ${modeLabel(mode)}`
        : `Showing ${shown.length} of ${pageHandles.length} products on this page. ${modeLabel(mode)}`}
    </p>
  </>
}
