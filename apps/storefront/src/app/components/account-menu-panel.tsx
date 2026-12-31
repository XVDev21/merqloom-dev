"use client"

import ActionIcon from './action-icon'
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { useEffect, useRef } from "react"
import { shopperReturn } from "../store/account/return-path"
import styles from "./account-menu.module.css"

const auth = "/store/account/auth/"

export default function AccountMenuPanel({ email, merchant, supplier = false, orders }: { email: string | null; merchant: boolean; supplier?: boolean; orders: boolean }) {
  // Another actor's session: no shopper sign-in, sign-up or account link, and no merchant sign-up.
  const elsewhere = email === null && (merchant || supplier)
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
    <summary><ActionIcon name="account"/>Account<ActionIcon name="chevron"/></summary>
    <div className={styles.panel}>
      {/* A signed-in merchant also has a shopper side. The label says which account these links are for. */}
      {/* Only when both are signed in; a merchant alone sees just Shop setup, with no shopper label. */}
      {merchant && email !== null && <p className={styles.label}>Shopper account</p>}
      {/* SESSION + TOAST v1: a merchant with no shopper session is offered no shopper sign-in, and a shopper no merchant sign-up. */}
      {email !== null ? <p>{email ? "Signed in as " + email : "Signed in"}</p> : !elsewhere && <>
        <a href={auth + "login?" + new URLSearchParams({ returnTo })}><ActionIcon name="sign-in"/>Sign in</a>
        <a href={auth + "login?" + new URLSearchParams({ mode: "signup", returnTo })}><ActionIcon name="user-plus"/>Create account</a>
      </>}
      {!elsewhere && <Link href="/store/account" prefetch={false} onClick={close}><ActionIcon name="account"/>Your account</Link>}
      {email && orders && <Link href="/store/account/orders" prefetch={false} onClick={close}><ActionIcon name="orders"/>Orders</Link>}
      {email && orders && <Link href="/store/account/notifications" prefetch={false} onClick={close}><ActionIcon name="bell"/>Order updates</Link>}
      {email !== null && <Link href="/store/account/security" prefetch={false} onClick={close}><ActionIcon name="sign-in"/>Account security</Link>}
      {/* A full navigation: the sign-out route is answered before any page, so it must never be prefetched. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      {email !== null && <a href={auth + "logout"}><ActionIcon name="sign-out"/>Sign out</a>}
      {merchant
        ? <Link className={styles.work} href="/onboarding" prefetch={false} onClick={close}><ActionIcon name="setup"/>Shop setup</Link>
        : email === null && !supplier && <Link className={styles.work} href="/sign-in?mode=create" prefetch={false} onClick={close}><ActionIcon name="shop"/>Become a merchant</Link>}
      <Link className={`${styles.work}`} href="/start/supplier" prefetch={false} onClick={close}><ActionIcon name="supplier"/>Become a supplier</Link>
    </div>
  </details>
}
