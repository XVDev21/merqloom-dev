import Link from 'next/link'
import { blockerText, CheckPrevious, syntheticPolicy, Expired, Fields, HiddenRequest, manila, NoticeBanner, sameAsLive, type Notice, type Overview, type PublishAction, type PublishRequest, type RestoreRequest, type Snapshot, type ActionIcons } from './publish-review'
import styles from './publish-review.module.css'

// One selected version, read privately. Restore is offered only when the overview allows it and the text differs from live.
export default function VersionDetail({ view, snapshot, requestId, action, notice, retry, icons }: {
  view: Overview; snapshot: Snapshot; requestId: string; action: PublishAction; notice?: Notice; retry?: PublishRequest | RestoreRequest; icons?: ActionIcons
}) {
  if (notice === 'expired') return <Expired back={'/onboarding/publish/versions/' + snapshot.number} />
  const isLive = view.live?.number === snapshot.number
  const matches = sameAsLive(view.live, snapshot)
  const policy = view.blockers.includes('POLICY_UNVERIFIED')
  const restoreRetry = retry?.action === 'restore' && view.canRestore ? retry : undefined
  const offer = view.canRestore && !matches
  return <section className={styles.review} aria-labelledby="version-heading">
    <NoticeBanner notice={notice} live={view.live} retry={!!restoreRetry} scope="restore" />
    <h1 id="version-heading">Version {snapshot.number}</h1>
    <p className={styles.state}>{snapshot.source === 'restore' ? `Restored from version ${snapshot.restoredFrom}` : 'Published'} {manila(snapshot.publishedAt)}.</p>
    <h2>What this version said</h2>
    <Fields shown={snapshot} />
    {isLive ? <p className={styles.note}>This is the live version.</p> : matches && <p className={styles.note}>This presentation matches the live version.</p>}
    {policy && <p className={styles.error}>{blockerText.POLICY_UNVERIFIED}</p>}
    {!policy && <p className={styles.note}>{syntheticPolicy}</p>}
    {restoreRetry ? <CheckPrevious retry={restoreRetry} action={action} icon={icons?.refresh} />
      : offer && <form action={action} className={styles.form}>
        <HiddenRequest request={{ action: 'restore', requestId, number: snapshot.number, liveRevision: view.liveRevision }} />
        <p id="restore-consequence">Restoring creates a new version with this text. Your saved draft, prices and stock are not changed.</p>
        <div className={styles.actions}><button type="submit" className={styles.primary} aria-describedby="restore-consequence">{icons?.restore}Restore this version</button></div>
      </form>}
    <nav className={styles.links} aria-label="Related pages">
      <Link className={styles.link} href="/onboarding/publish/versions" prefetch={false}>Back to versions</Link>
      <Link className={styles.link} href="/onboarding/publish" prefetch={false}>Back to publishing</Link>
    </nav>
  </section>
}
