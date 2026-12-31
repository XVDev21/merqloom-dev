"use client"

// Add to cart without leaving the page. The forms stay plain native POSTs: without script, or before it loads, nothing changes.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import ActionIcon from "../components/action-icon"
import styles from "./cart-toast.module.css"

export type AddResult = { kind: "added" } | { kind: "refused"; next: string } | { kind: "unknown" }

const RECOVERY: Record<string, string> = {
  "/store/cart": "Review cart",
  "/store/checkout": "Go to checkout",
  "/store/confirmation": "View your order",
  "/store/account/sign-in": "Sign in",
}
// The route answers these after a failed or unfinished step that may already have added the line (cart/action/route.ts).
const MAYBE_WRITTEN = new Set(["service", "expired"])
const recoveryPath = (next: string) => next.split("?")[0]

// One POST, never repeated. Only a confirmed answer is reported as added or refused; everything else is unknown.
export async function sendAdd(body: URLSearchParams, send: typeof fetch = fetch): Promise<AddResult> {
  try {
    const response = await send("/store/cart/action", {
      method: "POST", body, credentials: "same-origin", redirect: "error",
      headers: { "X-Merqloom-Add": "1" }, signal: AbortSignal.timeout(20000),
    })
    const data = await response.json()
    if (response.status === 200 && data?.added === true) return { kind: "added" }
    // The path must be exactly one of the listed routes, so no other origin, scheme or traversal gets through.
    if (response.status === 409 && data?.added === false && typeof data.next === "string" && Object.hasOwn(RECOVERY, recoveryPath(data.next))
      && !MAYBE_WRITTEN.has(new URLSearchParams(data.next.split("?")[1]).get("error") ?? "")) {
      return { kind: "refused", next: data.next }
    }
  } catch {}
  return { kind: "unknown" }
}

// Two cards can be pressed before the first answer has set the cart cookie, so every add on the page waits for the one before it.
let last: Promise<unknown> = Promise.resolve()
export function inTurn<T>(task: () => Promise<T>): Promise<T> {
  const next = last.then(task, task)
  last = next.catch(() => {})
  return next
}

// The live region exists before there is anything to say, and one serves the whole page.
function announcer() {
  let region = document.querySelector<HTMLElement>("[data-cart-announcer]")
  if (!region) {
    region = document.createElement("div")
    region.setAttribute("data-cart-announcer", "")
    region.setAttribute("role", "status")
    region.style.cssText = "position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap"
    document.body.append(region)
  }
  return region
}

function message(result: AddResult, name: string) {
  if (result.kind === "added") return `Added to your cart: ${name}`
  if (result.kind === "refused") return `${name} was not added.`
  return `We couldn’t confirm whether ${name} was added. Check your cart before adding it again.`
}

export function CartToast({ result, name, onDismiss }: { result: AddResult; name: string; onDismiss: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  // It sits at the bottom, and moves to the top when that would cover the control that still has focus.
  useEffect(() => {
    const toast = ref.current, focused = document.activeElement
    if (!toast || !focused || toast.contains(focused)) return
    delete toast.dataset.at
    // 24px: a small gap, plus the entrance animation, which starts up to 1rem low and is part of the box.
    if (focused.getBoundingClientRect().bottom > toast.getBoundingClientRect().top - 24) toast.dataset.at = "top"
  }, [result])
  const next = result.kind === "refused" ? result.next : "/store/cart"
  return <div ref={ref} className={styles.toast} role="group" aria-label="Cart update" data-cart-toast={result.kind}>
    <p>{message(result, name)}</p>
    {/* A full load, so the cart shown is the server's, never a page kept by the router. */}
    <a href={next}><span>{result.kind === "refused" ? RECOVERY[recoveryPath(next)] : "View cart"} <span aria-hidden="true">→</span></span></a>
    <button type="button" className={styles.dismiss} aria-label="Dismiss" onClick={onDismiss}><ActionIcon name="close" /></button>
  </div>
}

// The newest add owns the screen: starting one closes whatever another form was showing.
const CLEAR = "merqloom:cart-toast-clear"

export function useCartAdd(name: string) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<AddResult | null>(null)
  const sending = useRef(false)
  const trigger = useRef<HTMLButtonElement | null>(null)
  // Counts the times the page was left: an answer to a press made before that is no longer news.
  const visit = useRef(0)

  useEffect(() => {
    announcer()
    const clear = () => setResult(null)
    const leave = () => { visit.current++ }
    // Back from history: no earlier message. A request still waiting keeps its lock until it answers or times out.
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      setResult(null)
      announcer().textContent = ""
    }
    window.addEventListener(CLEAR, clear)
    window.addEventListener("pagehide", leave)
    window.addEventListener("pageshow", restore)
    return () => {
      window.removeEventListener(CLEAR, clear)
      window.removeEventListener("pagehide", leave)
      window.removeEventListener("pageshow", restore)
    }
  }, [])

  function dismiss() {
    const held = document.activeElement?.closest("[data-cart-toast]")
    setResult(null)
    announcer().textContent = ""
    // Focus goes back to the button that added, only if the toast had it.
    if (held) trigger.current?.focus()
  }

  useEffect(() => {
    if (!result) return
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) dismiss() }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  })

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    sending.current = true
    const form = event.currentTarget
    trigger.current = form.querySelector("button[type=submit]")
    // The fields are read now, so a later change to the quantity cannot alter what was asked for.
    const body = new URLSearchParams(new FormData(form) as unknown as Record<string, string>)
    window.dispatchEvent(new Event(CLEAR))
    announcer().textContent = ""
    setBusy(true)
    const pressed = visit.current
    void inTurn(() => sendAdd(body)).then(outcome => {
      sending.current = false
      setBusy(false)
      if (visit.current !== pressed) return
      window.dispatchEvent(new Event(CLEAR))
      setResult(outcome)
      announcer().textContent = message(outcome, name)
    })
  }

  return { busy, onSubmit, toast: result && <CartToast result={result} name={name} onDismiss={dismiss} /> }
}

// The product page's form. Its fields stay in the server component; `name` is what the toast calls the item.
export function AddToCartForm({ name, label, icon, className, children }: { name: string; label: string; icon: ReactNode; className?: string; children: ReactNode }) {
  const add = useCartAdd(name)
  return <>
    <form className={className} action="/store/cart/action" method="post" onSubmit={add.onSubmit}>
      {children}
      {/* aria-disabled, not disabled: the button keeps focus while it waits, and the hook refuses a second send. */}
      <button type="submit" className={styles.add} aria-disabled={add.busy || undefined}>{icon}<span>{add.busy ? "Adding…" : label}</span></button>
    </form>
    {add.toast}
  </>
}
