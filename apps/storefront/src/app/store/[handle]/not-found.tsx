import { productUnavailable } from "../product-unavailable"
import StoreState from "../store-state"
import styles from "../store.module.css"

export default function ProductNotFound() {
  return <div className={styles.browse}><StoreState {...productUnavailable} /></div>
}
