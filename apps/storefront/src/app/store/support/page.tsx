import Link from 'next/link'
import styles from '../store.module.css'

export const metadata = {title:'Support and returns | Merqloom Store'}

// C6 D3: a static page. C2 stores no support or returns content, only a verification flag, so this says so plainly and invents nothing.
export default function Support() {
  return <section className={styles.message}>
    <h1>Support and returns</h1>
    <p>{"This store hasn't confirmed its support contact and returns policy yet."}</p>
    <p>Until it does, there is no contact or returns promise to show here.</p>
    <p><Link href="/store">Back to store</Link></p>
  </section>
}
