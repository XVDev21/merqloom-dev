import { isSimulationCheckout } from './checkout-mode'
import styles from './store.module.css'

// The one place that says the store is in test mode. It shows only on a disposable stack that simulates checkout, and every store page that
// needs it renders this component; no page repeats the sentence. The attribute is what the guarded browser specs look for.
// `also` shows it outside test mode too: a product flagged synthetic is disclosed whatever the checkout mode (C6 D2.4).
export default function TestModeNotice({ also = false }: { also?: boolean }) {
  if (!(isSimulationCheckout() || also)) return null
  return <p className={styles.testMode} role="note" data-simulation-notice><strong>Test mode.</strong> Orders placed here are tests. No payment is taken and nothing is delivered.</p>
}
