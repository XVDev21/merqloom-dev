"use client"

import Link from "next/link"
import { useRef } from "react"
import NavigationPending from "../store/navigation-pending"
import styles from "../studio.module.css"

export default function StudioMenu({signedIn}:{signedIn:boolean}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const close = () => { if (menu.current) menu.current.open = false }

  return <details name="header-utilities" className={styles.mobileMenu} ref={menu} onKeyDown={event => {
    if (event.key === "Escape" && menu.current?.open) {
      close()
      menu.current.querySelector("summary")?.focus()
    }
  }}>
    <summary>Menu</summary>
    <nav aria-label="Mobile">
      <a href="#showcase" onClick={close}>How it works</a>
      <a href="#example-order" onClick={close}>Order study</a>
      <Link href={signedIn ? "/onboarding" : "/sign-in"} onClick={close}>{signedIn ? "Shop setup" : "Merchant sign-in"}</Link>
      <a href="#merchant-setup" onClick={close}>Shop setup information</a>
      <Link className={styles.menuStore} href="/store" prefetch={false}>
        Explore the store<NavigationPending label="Loading the store…" />
      </Link>
    </nav>
  </details>
}
