import Link from 'next/link'
import ActionIcon from '../components/action-icon'
import styles from './store-utilities.module.css'

// The store's utility band. Two links work. Notifications and the social accounts do not exist yet: they are plain text,
// marked coming soon, with nothing to press, no address, and no data behind them.
export default function StoreUtilities() {
  return <div className={styles.band}><div className={styles.rail}>
    <ul className={styles.links}>
      <li><Link href="/help"><ActionIcon name="help"/>Help Center</Link></li>
      <li><Link href="/store/support"><ActionIcon name="restore"/>Support<span className={styles.word}> and returns</span></Link></li>
    </ul>
    <ul className={styles.soon}>
      <li><ActionIcon name="bell"/><span className={styles.word}>Notifications</span></li>
      <li><ActionIcon name="facebook"/><span className={styles.word}>Facebook</span></li>
      <li><ActionIcon name="instagram"/><span className={styles.word}>Instagram</span></li>
      <li className={styles.note}><span className={styles.word}>Coming </span><span>soon</span></li>
    </ul>
  </div></div>
}
