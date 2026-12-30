import { browserSession, saveSession, withSessionLock, type Session } from '../session'

// The one-time view is cleared from a fresh read under the session lock, never by saving this render's older copy. Signed out,
// replaced, expired or showing another view by then: nothing is written. Lock held or store failing: the view stays.
export async function consumeEntry(token: string, shown: NonNullable<Session['entry']>) {
  await withSessionLock(token, async () => {
    const current = await browserSession(token)
    if (current.expired || current.session?.entry !== shown) return
    delete current.session.entry
    await saveSession(token, current.session)
  }).catch(() => {})
}
