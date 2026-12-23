import styles from './shop-introduction.module.css'

// The published shop introduction at the top of the store. It receives only the validated public response; the page
// renders nothing here when there is none. The merchant name appears in this component only, as a section heading
// (never an h1), and nothing here reads a cookie, storage or the buyer's cart.
export type PublicPresentation = { version: 1; name: string; tagline: string; introduction: string; preset: 'sage' }

export default function ShopIntroduction({ presentation }: { presentation: PublicPresentation }) {
  return <section className={styles.introduction} aria-labelledby="shop-introduction-heading">
    <h2 id="shop-introduction-heading">{presentation.name}</h2>
    {presentation.tagline && <p className={styles.tagline}>{presentation.tagline}</p>}
    {presentation.introduction && <p className={styles.body}>{presentation.introduction}</p>}
  </section>
}
