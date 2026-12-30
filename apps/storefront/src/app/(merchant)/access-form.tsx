import { redirect } from 'next/navigation'
import { merchantEntryElsewhere } from '../entry-guard'
import { readApplicant } from './session'
import { submitApplicant } from './actions'
import { EntryPanel } from './entry-switch'
import { merchantGoogleEnabled } from './google-config'
import styles from './entry.module.css'

// Google's own four-colour mark (branding guidelines): decorative, so the control's name stays "Continue with Google".
function GoogleMark() {
  return <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true" focusable="false">
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
  </svg>
}

// The single merchant entry page. `register` is the "Create account" mode; both modes share one Google control that
// signs in or creates after the provider has proved the identity, so the page never says whether an account exists.
export async function AccessForm({ register=false,error,back }: { register?:boolean;error?:string;back?:string }) {
  const current = await readApplicant().catch(()=>undefined)
  if (current) redirect(back ?? '/onboarding')
  // SESSION + TOAST v1: a shopper or supplier session sees no merchant entry; the return page is the merchant's, so it is ignored.
  const elsewhere = await merchantEntryElsewhere()
  if (elsewhere) redirect(elsewhere)
  const message = error === 'service' || current === undefined ? 'Merchant access is temporarily unavailable. Please try again.'
    : error === 'fields' ? 'Enter a valid email address and password.'
    : error === 'google' ? 'Google sign-in could not be completed. If you registered with a password, sign in with it.'
    : error === 'cancelled' ? 'Google sign-in was cancelled. You can try again.'
    : error === 'unavailable' ? 'Google sign-in is unavailable right now. You can still use your email and password.'
    : error && (register ? 'Registration could not be completed. If you already have an account, sign in to resume setup.' : 'Check your email and password and try again.')
  // Only a sign-in that works is offered.
  const social = merchantGoogleEnabled() && <div className={styles.social}>
    <a href="/merchant-auth/google"><GoogleMark />Continue with Google</a>
  </div>
  // Both form actions go to the client panel, which uses the one for the mode on screen.
  return <EntryPanel initial={register ? 'create' : 'sign-in'} message={message} social={social} back={back}
    signIn={submitApplicant.bind(null,false)} create={submitApplicant.bind(null,true)} />
}
