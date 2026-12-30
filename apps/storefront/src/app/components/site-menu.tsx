"use client"

import ActionIcon from './action-icon'
import Link from "next/link"
import { useRef } from "react"
import NavigationPending from "../store/navigation-pending"
import { navItems, type NavKind } from "./site-content"
import styles from "./site.module.css"

// The small-screen navigation, a side panel. It is a native disclosure, so it works without script, and it shares the
// header-utilities group with the Appearance control, so opening one closes the other. Script adds Escape and a tap on the scrim.
export default function SiteMenu({signedIn, kind, shopper, other}:{signedIn:boolean; kind:NavKind; shopper?:boolean; other?:boolean}) {
  const menu = useRef<HTMLDetailsElement>(null)
  const close = () => { if (menu.current) menu.current.open = false }
  const items = [{ href:"/", label:"Home" }, ...navItems(kind)]

  return <details name="header-utilities" className={styles.menu} ref={menu}
    onClick={event => { if (event.target === menu.current) close() }}
    onKeyDown={event => {
      if (event.key === "Escape" && menu.current?.open) {
        close()
        menu.current.querySelector("summary")?.focus()
      }
    }}>
    <summary><ActionIcon name="menu"/>Menu</summary>
    <nav aria-label="Mobile" className={styles.panel}>
      {items.map(item => item.href.startsWith("#") ? <a key={item.href} href={item.href} onClick={close}><ActionIcon to={item.href}/>{item.label}</a> : <Link key={item.href} href={item.href} onClick={close}><ActionIcon to={item.href}/>{item.label}</Link>)}
      {kind === "landing" && <Link href="/start" onClick={close}><ActionIcon name="shop"/>Start selling</Link>}
      {shopper && <Link href="/store/account" prefetch={false} onClick={close}><ActionIcon name="account"/>Your account</Link>}
      {(signedIn || (!shopper && !other)) && <Link href={signedIn ? "/onboarding" : "/sign-in"} onClick={close}><ActionIcon name={signedIn ? 'setup' : 'sign-in'}/>{signedIn ? "Shop setup" : "Merchant sign-in"}</Link>}
      <Link className={styles.panelStore} href="/store" prefetch={false}><ActionIcon name="store"/>Explore the store<NavigationPending label="Loading the store…" /></Link>
    </nav>
  </details>
}
