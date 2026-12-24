import { Appearance } from "../components/appearance"
import Link from "next/link"
import { isSimulationCheckout } from './checkout-mode'
import Brand from "../components/brand"
import palette from "../components/shop-palette.module.css"
import styles from "./store.module.css"

export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${palette.sage} ${styles.store}`}>
    <a className={styles.skip} href="#store-content">Skip to content</a>
    <header className={styles.header}>
      <Link className={styles.brand} href="/store"><Brand /> <span className={styles.brandSuffix}>Store</span></Link>
      <nav aria-label="Store">
        <Link href="/" aria-label="Merqloom Studio">Studio</Link>
        {!isSimulationCheckout() && <Link href="/store/account">Account</Link>}
        <Link href="/store/cart">Cart</Link><Appearance />
      </nav>
    </header>
    <main id="store-content" tabIndex={-1}>{children}</main>
    <footer className={styles.footer}>
      <span>Merqloom Store</span>
      <span><Link href="/store/support">Support and returns</Link> · <Link href="/">About Merqloom</Link></span>
    </footer>
  </div>
}
