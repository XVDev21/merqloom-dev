"use client"

import { useEffect, useState } from "react"

const storageKey = "merqloom-appearance"
const readAppearance = () => document.documentElement.dataset.appearance || "system"

// The parser executes this in the document head before any themed content paints.
export function Appearance() {
  const [choice, setChoice] = useState("system")
  useEffect(() => {
    const sync = () => setChoice(readAppearance())
    const storage = (event: StorageEvent) => {
      if (event.key !== storageKey && event.key !== null) return
      document.documentElement.dataset.appearance =
        event.newValue === "dark" || event.newValue === "light" ? event.newValue : "system"
      sync()
    }
    sync()
    window.addEventListener("storage", storage)
    return () => window.removeEventListener("storage", storage)
  }, [])
  return <select className="appearance" aria-label="Color theme" value={choice} onChange={event => {
    const next = event.target.value
    document.documentElement.dataset.appearance = next
    setChoice(next)
    try { localStorage.setItem(storageKey, next) } catch { /* Applies for this page when storage is unavailable. */ }
  }}>
    <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
  </select>
}
