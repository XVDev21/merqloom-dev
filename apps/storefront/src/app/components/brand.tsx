import styles from "./brand.module.css"

export default function Brand() {
  return <span className={styles.brand}>
    <span className={styles.mark} aria-hidden="true" />Merqloom
  </span>
}
