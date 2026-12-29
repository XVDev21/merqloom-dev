"use client"

// Device-local favourites: a list of store product handles kept in this browser only. No identity, no server, no order or account data.
import { useEffect, useState } from "react"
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

// Storage can be refused (private mode, quota, disabled). Then the toggle still works for this page view and nothing breaks.
function readSaved(): string[] {
  try { return parseSaved(window.localStorage.getItem(storageKey)) } catch { return [] }
}

function writeSaved(list: string[]) {
  try { window.localStorage.setItem(storageKey, serializeSaved(list)) } catch { /* not kept after this view */ }
  window.dispatchEvent(new Event(changed))
}

// Both controls read the same list, and each re-reads when the other changes it.
function useSaved() {
  const [saved, setSaved] = useState<string[]>([])
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const refresh = () => setSaved(readSaved())
    refresh()
    setReady(true)
    window.addEventListener(changed, refresh)
    window.addEventListener("storage", refresh)
    return () => { window.removeEventListener(changed, refresh); window.removeEventListener("storage", refresh) }
  }, [])
  return { saved, ready }
}

export function FavoriteButton({ handle: product, title }: { handle: string; title: string }) {
  const { saved, ready } = useSaved()
  const on = saved.includes(product)
  return <button type="button" className={styles.favorite} aria-pressed={on} disabled={!ready}
    aria-label={`Save ${title}`}
    onClick={() => writeSaved(toggleSaved(saved, product))}>
    <ActionIcon name={on ? "heart-filled" : "heart"} />{on ? "Saved" : "Save"}
  </button>
}

// The saved filter shows only the cards on this page that are saved, in page order. It is never presented as the full saved list.
export function visibleCards(page: string[], saved: string[], active: boolean): string[] {
  return active ? page.filter(handle => saved.includes(handle)) : page
}

// Shows only the saved cards of this page. It says so: it is not the full saved list, which spans pages.
export function SavedFilter() {
  const { saved, ready } = useSaved()
  const [active, setActive] = useState(false)
  const [onPage, setOnPage] = useState<string[]>([])
  useEffect(() => {
    setOnPage(Array.from(document.querySelectorAll<HTMLElement>("[data-handle]"), item => item.dataset.handle ?? ""))
  }, [])
  useEffect(() => {
    const shown = visibleCards(onPage, saved, active)
    document.querySelectorAll<HTMLElement>("[data-handle]").forEach(item => {
      item.hidden = !shown.includes(item.dataset.handle ?? "")
    })
  }, [active, saved, onPage])
  const shown = visibleCards(onPage, saved, active)
  return <>
    <button type="button" className={styles.savedFilter} aria-pressed={active} disabled={!ready}
      onClick={() => setActive(!active)}>
      <ActionIcon name="heart" />Saved on this page
    </button>
    {active && shown.length === 0 && <p className={styles.savedEmpty} role="status">
      No products on this page are saved. Turn the filter off to see every product.
    </p>}
  </>
}
