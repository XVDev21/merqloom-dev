"use client"

import { useLinkStatus } from "next/link"
import styles from "./store.module.css"

export default function NavigationPending({ label }: { label: string }) {
  const { pending } = useLinkStatus()
  return <span className={styles.navigationPending} role="status" aria-live="polite">{pending ? label : ""}</span>
}
