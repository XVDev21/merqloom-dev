"use client"

// Saved products: signed out, a list of store product handles kept in this browser only; signed in, the same list kept on the
// account through /store/account/saved (B1), merged once from this device and then cleared here. No order data.
// One provider owns the list and the filter for the catalog grid. Storage is best effort: a refused write never undoes a toggle.
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"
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

// The account's answer: its list; "device" when signed out (404), so the list stays here; or "failed".
export type SavedAnswer = { kind: "list"; list: string[] } | { kind: "device" } | { kind: "failed" }
export async function readAnswer(response: { ok: boolean; status: number; json: () => Promise<unknown> }): Promise<SavedAnswer> {
  if (response.status === 404) return { kind: "device" }
  if (!response.ok) return { kind: "failed" }
  const list = accountList(await response.json().catch(() => null))
  return list ? { kind: "list", list } : { kind: "failed" }
}
async function post(body: object): Promise<SavedAnswer> {
  try {
    return await readAnswer(await fetch(savedEndpoint, { method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))
  } catch { return { kind: "failed" } }
}

// The cart's "Save for later": the product joins the account list, or this device's list for a guest. True only once it is kept.
export async function saveForLater(product: string, send: (body: object) => Promise<SavedAnswer> = post,
  store?: Pick<Storage, "getItem" | "setItem">): Promise<boolean> {
  const answer = await send({ action: "merge", handles: [product] })
  if (answer.kind === "list") return answer.list.includes(product)
  if (answer.kind !== "device") return false
  try {
    const device = store ?? window.localStorage
    const list = parseSaved(device.getItem(storageKey))
    if (list.includes(product)) return true
    const next = toggleSaved(list, product)
    if (!next.includes(product)) return false
    device.setItem(storageKey, serializeSaved(next))
    return true
  } catch { return false }
}

type SavedState = { saved: string[]; ready: boolean; mode: SavedMode; active: boolean; setActive: (on: boolean) => void; toggle: (product: string) => void }
const SavedContext = createContext<SavedState>({ saved: [], ready: false, mode: "device", active: false, setActive: () => {}, toggle: () => {} })

// The filter resets on a new page load, so it never hides products the shopper has not asked to see on this view.
export function SavedProvider({ children }: { children: ReactNode }) {
  const [saved, setSaved] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  const [active, setActive] = useState(false)
  const [mode, setModeState] = useState<SavedMode>("device")
  const modeRef = useRef<SavedMode>("device")
  // The last list the account confirmed, the queue of account writes, and how many are still waiting.
  const confirmed = useRef<string[]>([])
  const queue = useRef<Promise<void>>(Promise.resolve())
  const waiting = useRef(0)
  const setMode = (next: SavedMode) => { modeRef.current = next; setModeState(next) }
  useEffect(() => {
    let live = true
    // The controls stay hidden until the first answer, so no toggle can land between the device read and the account answer.
    const start = () => {
      const device = readSaved()
      void post(firstRequest(device)).then(answer => {
        if (!live) return
        if (answer.kind === "list") {
          // Signed in: the device list has joined the account, so this device keeps nothing of this buyer.
          try { window.localStorage.removeItem(storageKey) } catch { /* nothing kept to clear */ }
          confirmed.current = answer.list
          setMode("account"); setSaved(answer.list)
        } else { setMode("device"); setSaved(device) }
        setReady(true)
      })
    }
    // The first read runs after the effect, so the server and first client render stay the same.
    queueMicrotask(() => { if (live) start() })
    const onStorage = () => { if (modeRef.current === "device") setSaved(readSaved()) }
    // A page restored from the back-forward cache may be after a sign-out: drop the account list and ask again.
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      setReady(false); confirmed.current = []; setMode("device"); setSaved([])
      start()
    }
    window.addEventListener("storage", onStorage)
    window.addEventListener("pageshow", onPageShow)
    return () => {
      live = false
      window.removeEventListener("storage", onStorage)
      window.removeEventListener("pageshow", onPageShow)
    }
  }, [])
  const toggle = (product: string) => {
    if (modeRef.current === "device") return setSaved(current => nextSavedState(current, product, writeStored))
    // The page shows the change at once. Account writes go one at a time, each against the last confirmed list.
    setSaved(current => toggleSaved(current, product))
    waiting.current += 1
    queue.current = queue.current.then(async () => {
      if (modeRef.current !== "account") { waiting.current -= 1; return }
      let answer = await post(toggleRequest(confirmed.current, product))
      // A refused write is followed by a read, so the page goes back to what the account holds.
      if (answer.kind === "failed") answer = await post({ action: "read" })
      waiting.current -= 1
      if (answer.kind === "device") { confirmed.current = []; setMode("device"); setSaved(readSaved()); return }
      if (answer.kind === "list") confirmed.current = answer.list
      // While later toggles wait, their changes stay on the page; the last answer settles it.
      if (waiting.current === 0) setSaved(confirmed.current)
    })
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
