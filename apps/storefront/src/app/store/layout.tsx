import Link from "next/link"
import Brand from "../components/brand"
import styles from "./store.module.css"

export default function StoreLayout({ children }: { children: React.ReactNode }) {
  return <div className={styles.store}>
    <a className={styles.skip} href="#store-content">Skip to content</a>
    <header className={styles.header}>
      <Link className={styles.brand} href="/store"><Brand /> <span className={styles.brandSuffix}>Store</span></Link>
      <nav aria-label="Store">
        <Link href="/store/cart">Cart</Link>{" · "}
        <Link href="/">Merqloom Studio</Link>
      </nav>
    </header>
    <main id="store-content" tabIndex={-1}>{children}</main>
    <footer className={styles.footer}>
      <p>Fictional products. No charges or deliveries.</p>
      <Link href="/">About Merqloom</Link>
    </footer>
  </div>
}
