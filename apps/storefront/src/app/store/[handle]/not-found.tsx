import StoreState from "../store-state"
import styles from "../store.module.css"

export default function ProductNotFound() {
  return <div className={styles.browse}><StoreState title="Product not found" message="That product is unavailable in the demo catalog."
    href="/store" label="Browse the catalog" /></div>
}
