"use client"

import ActionIcon from '../components/action-icon'
import { useState, type ReactNode } from "react"
import styles from "./store.module.css"

export default function TrayGallery({ finish, children }: { finish: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <>
    <div className={styles.galleryStage}>
      {children}
      {open && <iframe className={styles.galleryFrame} title="Desk tray inspection"
        src={`/review/desk-tray-3d/gallery.html?finish=${finish}`} />}
    </div>
    <button className={styles.galleryToggle} type="button" aria-expanded={open}
      onClick={() => setOpen(!open)}>
      <ActionIcon name={open ? 'close' : 'preview'}/>
      {open ? "Close 3D" : "View in 3D"}
    </button>
    <noscript><style>{`button[aria-expanded].${styles.galleryToggle} {display:none}`}</style></noscript>
  </>
}
