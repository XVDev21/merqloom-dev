import Link from 'next/link'
import { Expired, manila, NoticeBanner, type Notice, type Overview } from './publish-review'
import styles from './publish-review.module.css'

// Summaries only: number, time and source. The text of a version is read on its own page.
export default function VersionList({ view, notice }: { view: Overview; notice?: Notice }) {
  if (notice === 'expired') return <Expired back="/onboarding/publish/versions" />
  const { history, live } = view
  return <section className={styles.review} aria-labelledby="versions-heading">
    <NoticeBanner notice={notice} live={live} scope="restore" />
    <h1 id="versions-heading">Previous versions</h1>
    {history.length === 0
      ? <p className={styles.lead}>Nothing has been published yet.</p>
      : <>
        <p className={styles.lead}>Select a version to see exactly what it said. Restoring one creates a new version; your saved draft, prices and stock are not changed.</p>
        <ul className={styles.versions}>{history.map(item => <li key={item.number}>
          <Link href={`/onboarding/publish/versions/${item.number}`} prefetch={false} aria-label={`View version ${item.number}`}>Version {item.number}</Link>
          <span>{manila(item.publishedAt)}</span>
          <span>{item.source === 'restore' ? `Restored from version ${item.restoredFrom}` : 'Published'}</span>
          {live?.number === item.number && <strong className={styles.live}>Live now</strong>}
        </li>)}</ul>
        {history.length >= 10 && <p className={styles.note}>Showing the most recent 10 versions.</p>}
      </>}
    <nav className={styles.links} aria-label="Related pages">
      <Link className={styles.link} href="/onboarding/publish" prefetch={false}>Back to publishing</Link>
      <Link className={styles.link} href="/onboarding" prefetch={false}>Back to setup</Link>
    </nav>
  </section>
}
