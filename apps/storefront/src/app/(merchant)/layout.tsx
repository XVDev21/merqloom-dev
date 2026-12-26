import Link from 'next/link'
import Brand from '../components/brand'
import { Appearance } from '../components/appearance'
import palette from '../components/palette.module.css'
import styles from './merchant.module.css'

// The signed-in console keeps its own quiet header; its colours come from the shared site palette (palette B).
export default function MerchantLayout({children}:{children:React.ReactNode}) {
  return <div className={`${palette.site} ${styles.merchant}`}>
    <header>
      <div className={styles.identity}><Link href="/" aria-label="Merqloom Platform"><Brand /></Link><span>Merchant console</span></div>
      <Appearance />
    </header>
    <main>{children}</main>
  </div>
}
