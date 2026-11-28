import styles from "./brand.module.css"

export default function Brand({ reverse = false }: { reverse?: boolean }) {
  return <span className={`${styles.brand} ${reverse ? styles.reverse : ""}`}>
    <span className={styles.mark} aria-hidden="true" />Merqloom
  </span>
}
