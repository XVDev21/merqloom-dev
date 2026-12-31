"use client"

// Add to cart without leaving the page. The forms stay plain native POSTs: without script, or before it loads, nothing changes.
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type HTMLAttributes, type ReactNode, type Ref } from "react"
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

type Toast = { id: number; result: AddResult; name: string; trigger?: HTMLElement | null }
type Stack = { toasts: Toast[]; expanded: boolean }
const EMPTY: Stack = { toasts: [], expanded: false }
const SHOWN_FOR = 4000, EXTRA_PER_NEW = 10000

// One stack for the page, newest first, and its clock. These messages only inform, so all of them close by themselves
// (docs/design/DESIGN_SYSTEM.md). One that asked the shopper to decide something would have to stay; there is none yet.
function createToasts() {
  let state = EMPTY, id = 0, since = 0, timer: ReturnType<typeof setTimeout> | undefined
  const left = new Map<number, number>(), held = new Set<string>(), listeners = new Set<() => void>()
  const publish = (next: Stack) => {
    if (next.toasts.length < 2) next = { ...next, expanded: false }
    // Nothing on screen can be under the pointer or hold focus.
    if (!next.toasts.length) { held.delete("hover"); held.delete("focus") }
    state = next
    listeners.forEach(run => run())
  }
  // Every change goes between these: spend the time that has passed, then set the clock for what remains.
  function spend() {
    const now = Date.now()
    if (!held.size) for (const [key, ms] of left) left.set(key, ms - (now - since))
    since = now
  }
  function wind() {
    clearTimeout(timer)
    if (!held.size && left.size) timer = setTimeout(expire, Math.max(0, Math.min(...left.values())))
  }
  function expire() {
    spend()
    for (const [key, ms] of left) if (ms <= 0) left.delete(key)
    publish({ ...state, toasts: state.toasts.filter(item => left.has(item.id)) })
    wind()
  }
  return {
    subscribe(run: () => void) { listeners.add(run); return () => { listeners.delete(run) } },
    snapshot: () => state,
    push(toast: Omit<Toast, "id">) {
      spend()
      for (const [key, ms] of left) left.set(key, ms + EXTRA_PER_NEW)
      left.set(++id, SHOWN_FOR)
      // With focus in the stack it stays open, so the focused message is never folded away under the new one.
      publish({ toasts: [{ ...toast, id }, ...state.toasts], expanded: state.expanded || held.has("focus") })
      wind()
    },
    dismiss(key: number) {
      spend()
      left.delete(key)
      publish({ ...state, toasts: state.toasts.filter(item => item.id !== key) })
      wind()
    },
    setExpanded(expanded: boolean) { if (expanded !== state.expanded) publish({ ...state, expanded }) },
    hold(reason: "hover" | "focus" | "hidden") { spend(); held.add(reason); wind() },
    release(reason: "hover" | "focus" | "hidden") { spend(); held.delete(reason); wind() },
    clear() { left.clear(); publish(EMPTY); wind() },
  }
}
export const toasts = createToasts()

type StackProps = Stack & {
  onToggle: () => void; onDismiss: (id: number) => void
  region?: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }
}

function ToastItem({ toast, depth, folded, onDismiss }: { toast: Toast; depth: number; folded: boolean; onDismiss: (id: number) => void }) {
  const { result, name } = toast
  const next = result.kind === "refused" ? result.next : "/store/cart"
  return <li className={styles.toast} data-cart-toast={result.kind} data-id={toast.id} data-depth={folded ? Math.min(depth, 3) : 0} inert={folded && depth > 0}>
    <p>{message(result, name)}</p>
    {/* A full load, so the cart shown is the server's, never a page kept by the router. */}
    <a href={next}><span>{result.kind === "refused" ? RECOVERY[recoveryPath(next)] : "View cart"} <span aria-hidden="true">→</span></span></a>
    <button type="button" className={styles.dismiss} aria-label="Dismiss" onClick={() => onDismiss(toast.id)}><ActionIcon name="close" /></button>
  </li>
}

// The newest is shown in full. Folded, two older ones peek from behind it and the rest are counted.
export function ToastStack({ toasts: list, expanded, onToggle, onDismiss, region }: StackProps) {
  if (!list.length) return null
  return <div {...region} className={styles.stack} role="region" aria-label="Notifications" data-cart-toasts="" data-expanded={expanded}>
    {list.length > 1 && <button type="button" className={styles.toggle} aria-expanded={expanded} onClick={onToggle}>
      <ActionIcon name="chevron" />{expanded ? "Show fewer" : `Show all notifications (${list.length})`}
    </button>}
    <ol>{list.map((toast, depth) => <ToastItem key={toast.id} toast={toast} depth={depth} folded={!expanded} onDismiss={onDismiss} />)}</ol>
    {!expanded && list.length > 3 && <p className={styles.more}>+{list.length - 3} more</p>}
  </div>
}

// How far to scroll so a control is no longer under the stack: down when the stack is at the bottom, up when it is at the top.
export function uncover(control: DOMRect, stack: DOMRect, below: boolean) {
  if (control.bottom <= stack.top || control.top >= stack.bottom || control.right <= stack.left || control.left >= stack.right) return 0
  if (control.height > 200) return 0
  return below ? control.bottom - stack.top + 8 : control.top - stack.bottom - 8
}

// The stack sits far from the add button in the document. Tab steps from the button into it and, from its last control, on to
// whatever follows the button. Focus still moves only when the shopper presses Tab. `hold` stops the browser's own step.
export function tabTarget<T>({ focused, shift, controls, triggers, back }: { focused: T; shift: boolean; controls: T[]; triggers: T[]; back: T | null }) {
  if (!controls.length) return null
  if (!shift && triggers.includes(focused)) return { to: controls[0], hold: true }
  if (!back) return null
  if (shift && focused === controls[0]) return { to: back, hold: true }
  if (!shift && focused === controls[controls.length - 1]) return { to: back, hold: false }
  return null
}

// Mounted once, by the store layout, so messages outlast the card or page that raised them.
export function CartToasts() {
  const { toasts: list, expanded } = useSyncExternalStore(toasts.subscribe, toasts.snapshot, () => EMPTY)
  const ref = useRef<HTMLDivElement>(null)
  // The add button Tab came in from, so that Tab can leave from there again.
  const entry = useRef<HTMLElement | null>(null)

  useEffect(() => {
    announcer()
    const seen = () => { if (document.hidden) toasts.hold("hidden"); else toasts.release("hidden") }
    const forget = () => { toasts.clear(); announcer().textContent = "" }
    // Back from history: no earlier message.
    const restore = (event: PageTransitionEvent) => { if (event.persisted) forget() }
    const outside = (event: Event) => { if (ref.current && !ref.current.contains(event.target as Node)) toasts.setExpanded(false) }
    seen()
    document.addEventListener("visibilitychange", seen)
    document.addEventListener("pointerdown", outside)
    window.addEventListener("pageshow", restore)
    return () => {
      document.removeEventListener("visibilitychange", seen)
      document.removeEventListener("pointerdown", outside)
      window.removeEventListener("pageshow", restore)
      forget()
    }
  }, [])

  // A focused element that is removed sends no blur.
  useEffect(() => {
    if (!ref.current?.contains(document.activeElement)) toasts.release("focus")
  }, [list, expanded])

  // Wide screens show it under the store header, so it never covers Cart or Account, wherever the page is scrolled.
  // The folded stack never hides the control in use: the page scrolls that far, and focus stays where it is.
  useEffect(() => {
    if (!list.length) return
    const place = () => {
      const header = document.querySelector("header") // the store layout's own, the first on the page
      ref.current?.style.setProperty("--toast-top", `${Math.max(12, (header?.getBoundingClientRect().bottom ?? 0) + 8)}px`)
    }
    const reveal = () => {
      const region = ref.current
      const focused = document.activeElement
      const control = focused && focused !== document.body ? focused : list[0].trigger
      if (expanded || !region || !control?.isConnected || region.contains(control)) return
      // Scrolling up can bring the header back, which moves a top stack down, so it is checked once more.
      for (let pass = 0; pass < 2; pass++) {
        const by = uncover(control.getBoundingClientRect(), region.getBoundingClientRect(), !window.matchMedia("(min-width:768px)").matches)
        if (!by) return
        window.scrollBy({ top: by, behavior: "instant" })
        place()
      }
    }
    place()
    reveal()
    window.addEventListener("scroll", place, { passive: true })
    window.addEventListener("resize", place)
    document.addEventListener("focusin", reveal)
    return () => {
      window.removeEventListener("scroll", place); window.removeEventListener("resize", place)
      document.removeEventListener("focusin", reveal)
    }
  }, [list, expanded])

  function dismiss(id: number) {
    const region = ref.current
    // Focus moves only if the stack had it: to the next message in an open list, else back to the button that added.
    if (region?.contains(document.activeElement)) {
      const at = list.findIndex(item => item.id === id)
      const beside = expanded ? list[at + 1] ?? list[at - 1] : undefined
      const to = (beside && region.querySelector<HTMLElement>(`[data-id="${beside.id}"] button`))
        ?? (list[at]?.trigger?.isConnected ? list[at].trigger : document.getElementById("store-content"))
      to?.focus()
    }
    toasts.dismiss(id)
    announcer().textContent = ""
  }

  useEffect(() => {
    if (!list.length) return
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const focused = document.activeElement as HTMLElement
        const controls = [...ref.current?.querySelectorAll<HTMLElement>("button, a") ?? []].filter(item => !item.closest("[inert]") && (typeof item.checkVisibility !== "function" || item.checkVisibility({ visibilityProperty: true })))
        const triggers = list.flatMap(item => item.trigger?.isConnected ? [item.trigger] : [])
        if (triggers.includes(focused)) entry.current = focused
        const back = entry.current?.isConnected ? entry.current : triggers[0] ?? null
        const step = tabTarget({ focused, shift: event.shiftKey, controls, triggers, back })
        if (!step) return
        if (step.hold) event.preventDefault()
        step.to.focus()
        return
      }
      if (event.key !== "Escape") return
      const focused = document.activeElement, region = ref.current
      const inside = Boolean(region?.contains(focused))
      if (expanded) {
        // The folded messages cannot hold focus, so it goes to the toggle first.
        if (inside) region?.querySelector<HTMLElement>("[aria-expanded]")?.focus()
        toasts.setExpanded(false)
      } else if (inside || list.some(item => item.trigger === focused)) {
        // From elsewhere on the page Escape leaves the messages alone, so an unrelated key press does not close them.
        dismiss(Number(focused?.closest("[data-id]")?.getAttribute("data-id") ?? list[0].id))
      }
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  })

  return <ToastStack toasts={list} expanded={expanded} onToggle={() => toasts.setExpanded(!expanded)} onDismiss={dismiss} region={{
    ref,
    onPointerEnter: () => toasts.hold("hover"),
    onPointerLeave: () => toasts.release("hover"),
    onFocus: () => toasts.hold("focus"),
    onBlur: event => { if (!event.currentTarget.contains(event.relatedTarget)) toasts.release("focus") },
    // A click or tap on the folded stack itself opens it.
    onClick: event => { if (list.length > 1 && !(event.target as Element).closest("a, button")) toasts.setExpanded(true) },
  }} />
}

export function useCartAdd(name: string) {
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  // Counts the times the page was left: an answer to a press made before that is no longer news.
  const visit = useRef(0)

  useEffect(() => {
    announcer()
    const leave = () => { visit.current++ }
    window.addEventListener("pagehide", leave)
    return () => window.removeEventListener("pagehide", leave)
  }, [])

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (sending.current) return
    sending.current = true
    const form = event.currentTarget
    const trigger = form.querySelector<HTMLElement>("button[type=submit]")
    // The fields are read now, so a later change to the quantity cannot alter what was asked for.
    const body = new URLSearchParams(new FormData(form) as unknown as Record<string, string>)
    announcer().textContent = ""
    setBusy(true)
    const pressed = visit.current
    void inTurn(() => sendAdd(body)).then(outcome => {
      sending.current = false
      setBusy(false)
      if (visit.current !== pressed) return
      toasts.push({ result: outcome, name, trigger })
      announcer().textContent = message(outcome, name)
    })
  }

  return { busy, onSubmit }
}

// The product page's form. Its fields stay in the server component; `name` is what the toast calls the item.
export function AddToCartForm({ name, label, icon, className, children }: { name: string; label: string; icon: ReactNode; className?: string; children: ReactNode }) {
  const add = useCartAdd(name)
  return <form className={className} action="/store/cart/action" method="post" onSubmit={add.onSubmit}>
    {children}
      {/* aria-disabled, not disabled: the button keeps focus while it waits, and the hook refuses a second send. */}
      <button type="submit" className={styles.add} aria-disabled={add.busy || undefined}>{icon}<span>{add.busy ? "Adding…" : label}</span></button>
    </form>
}
