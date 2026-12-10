import { redirect } from 'next/navigation'
import { readApplicant } from '../session'
import { signOutApplicant } from '../actions'
import PendingButton from '../../store/pending-button'
export const metadata = { title:'Shop setup | Merqloom' }
export default async function Onboarding({searchParams}:{searchParams:Promise<{error?:string}>}) {
  const applicant = await readApplicant().catch(()=>undefined)
  if (applicant === undefined) return <><h1>Shop setup</h1><p role="alert">Setup is temporarily unavailable.</p><form action="/onboarding"><button>Retry setup</button></form></>
  if (!applicant) redirect('/sign-in')
  return <><h1>Shop setup</h1><p>Signed in as <strong>{applicant.email}</strong>.</p>
    <h2>Awaiting assisted setup</h2><p>Your merchant account is ready. Give your setup contact this email address so they can arrange access to your store.</p>
    {(await searchParams).error === 'logout' && <p role="alert">Sign-out could not be completed. Try again.</p>}
    <form action={signOutApplicant}><PendingButton pending="Signing out…">Sign out</PendingButton></form>
  </>
}
