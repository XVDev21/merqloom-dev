"use client"

import Link from "next/link"
import { useRef } from "react"
import NavigationPending from "../store/navigation-pending"
import styles from "../platform.module.css"

// The phone navigation for the Platform page. It shares the header-utilities group with the Appearance control, so opening one closes the other.
export default function PlatformMenu({signedIn}:{signedIn:boolean}) {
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
      <a href="#how-it-works" onClick={close}>How it works</a>
      <a href="#included" onClick={close}>What’s included</a>
      <Link href={signedIn ? "/onboarding" : "/sign-in"} onClick={close}>{signedIn ? "Shop setup" : "Merchant sign-in"}</Link>
      <Link className={styles.menuStore} href="/store" prefetch={false}>
        Explore the store<NavigationPending label="Loading the store…" />
      </Link>
    </nav>
  </details>
}
