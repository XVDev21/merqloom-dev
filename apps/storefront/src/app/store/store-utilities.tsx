import Link from 'next/link'
import ActionIcon from '../components/action-icon'
import styles from './store-utilities.module.css'

// The store's utility band. Help and support always link. `updates` (store-band.tsx) makes Notifications a link to order
// updates; otherwise it, like the social accounts, is plain text marked coming soon, with nothing to press and no address.
export default function StoreUtilities({ updates = false }: { updates?: boolean }) {
  return <div className={styles.band}><div className={styles.rail}>
    <ul className={styles.links}>
      <li><Link href="/help"><ActionIcon name="help"/>Help Center</Link></li>
      <li><Link href="/store/support"><ActionIcon name="restore"/><span>Support<span className={styles.word}> and returns</span></span></Link></li>
      {updates && <li><Link className={styles.updates} href="/store/account/notifications" prefetch={false}><ActionIcon name="bell"/><span className={styles.word}>Notifications</span></Link></li>}
    </ul>
    <ul className={styles.soon}>
      {!updates && <li><ActionIcon name="bell"/><span className={styles.word}>Notifications</span></li>}
      <li><ActionIcon name="facebook"/><span className={styles.word}>Facebook</span></li>
      <li><ActionIcon name="instagram"/><span className={styles.word}>Instagram</span></li>
      <li className={styles.note}>Coming soon</li>
    </ul>
  </div></div>
}
