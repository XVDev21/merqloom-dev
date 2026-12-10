import Link from 'next/link'
import Brand from '../components/brand'
import { Appearance } from '../components/appearance'
import styles from './merchant.module.css'

export default function MerchantLayout({children}:{children:React.ReactNode}) {
  return <div className={styles.merchant}>
    <header><Link href="/" aria-label="Merqloom Platform"><Brand /></Link><Appearance /></header>
    <main>{children}</main>
  </div>
}
