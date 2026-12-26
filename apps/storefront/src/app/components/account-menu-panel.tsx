"use client"

import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { useEffect, useRef } from "react"
import { shopperReturn } from "../store/account/return-path"
import styles from "./account-menu.module.css"

const auth = "/store/account/auth/"

export default function AccountMenuPanel({ email, merchant, orders }: { email: string | null; merchant: boolean; orders: boolean }) {
  const menu = useRef<HTMLDetailsElement>(null)
  const path = usePathname()
  const query = useSearchParams().toString()
  const returnTo = shopperReturn(query ? path + "?" + query : path) ?? "/store"
  const close = () => { if (menu.current) menu.current.open = false }

  useEffect(() => {
    const outside = (event: Event) => { if (event.target instanceof Node && !menu.current?.contains(event.target)) close() }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("focusin", outside)
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside) }
  }, [])

  return <details name="header-utilities" className={styles.menu} ref={menu} onKeyDown={event => {
    if (event.key === "Escape" && menu.current?.open) {
      close()
      menu.current.querySelector("summary")?.focus()
      event.stopPropagation()
    }
  }}>
    <summary>Account</summary>
    <div className={styles.panel}>
      {/* A signed-in merchant also has a shopper side. The label says which account these links are for. */}
      {merchant && <p className={styles.label}>Shopper account</p>}
      {email ? <p>Signed in as {email}</p> : <>
        <a href={auth + "login?" + new URLSearchParams({ returnTo })}>Sign in</a>
        <a href={auth + "login?" + new URLSearchParams({ mode: "signup", returnTo })}>Create account</a>
      </>}
      <Link href="/store/account" prefetch={false} onClick={close}>Your account</Link>
      {email && orders && <Link href="/store/account/orders" prefetch={false} onClick={close}>Orders</Link>}
      {/* A full navigation: the sign-out route is answered before any page, so it must never be prefetched. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      {email && <a href={auth + "logout"}>Sign out</a>}
      {merchant
        ? <Link className={styles.work} href="/onboarding" prefetch={false} onClick={close}>Shop setup</Link>
        : <Link className={styles.work} href="/sign-in?mode=create" prefetch={false} onClick={close}>Become a merchant</Link>}
      <Link className={`${styles.work}`} href="/start/supplier" prefetch={false} onClick={close}>Become a supplier</Link>
    </div>
  </details>
}
