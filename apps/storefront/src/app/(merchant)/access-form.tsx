import { redirect } from 'next/navigation'
import { readApplicant } from './session'
import { submitApplicant } from './actions'
import PendingButton from '../store/pending-button'
import { merchantGoogleEnabled } from './google-config'
import styles from './merchant.module.css'

// Google's own four-colour mark (branding guidelines): decorative, so the control's name stays "Continue with Google".
function GoogleMark({ muted = false }: { muted?:boolean }) {
  return <svg viewBox="0 0 48 48" width="20" height="20" aria-hidden="true" focusable="false" opacity={muted ? .5 : undefined}>
    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/>
    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/>
    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/>
    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/>
  </svg>
}

// The single merchant entry page. `register` is the "Create account" mode; both modes share one Google control that
// signs in or creates after the provider has proved the identity, so the page never says whether an account exists.
export async function AccessForm({ register=false,error }: { register?:boolean;error?:string }) {
  const current = await readApplicant().catch(()=>undefined)
  if (current) redirect('/onboarding')
  const google = merchantGoogleEnabled()
  const message = error === 'service' || current === undefined ? 'Merchant access is temporarily unavailable. Please try again.'
    : error === 'fields' ? 'Enter a valid email address and password.'
    : error === 'google' ? 'Google sign-in could not be completed. If you registered with a password, sign in with it.'
    : error === 'cancelled' ? 'Google sign-in was cancelled. You can try again.'
    : error === 'unavailable' ? 'Google sign-in is unavailable right now. You can still use your email and password.'
    : error && (register ? 'Registration could not be completed. If you already have an account, sign in to resume setup.' : 'Check your email and password and try again.')
  return <div className={styles.entry}>
    <h1>{register ? 'Start your shop.' : 'Merchant sign-in'}</h1>
    <nav className={styles.modes} aria-label="Account access">
      <a href="/sign-in" aria-current={register ? undefined : 'page'}>Sign in</a>
      <a href="/sign-in?mode=create" aria-current={register ? 'page' : undefined}>Create account</a>
    </nav>
    <p>{register ? 'Create a merchant account to begin assisted shop setup. An operator will need to connect your store before you can manage it.' : 'Sign in to check your shop setup.'}</p>
    {message && <p role="alert">{message}</p>}
    <div className={styles.social}>
      {google
        ? <a href="/merchant-auth/start"><GoogleMark />Continue with Google</a>
        : <button type="button" disabled><GoogleMark muted />Continue with Google <small>Unavailable</small></button>}
      <button type="button" disabled>Continue with Apple <small>Unavailable</small></button>
    </div>
    {!register && <p className={styles.methodNote}>Registered with a password? Keep signing in with your email and password.</p>}
    <p className={styles.divider}>Or use your email</p>
    <form action={submitApplicant.bind(null,register)}>
      <label>Email address<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
      <label>Password<input name="password" type="password" autoComplete={register?'new-password':'current-password'} minLength={register?12:1} maxLength={128} required aria-describedby={register?'password-guidance':undefined} /></label>
      {register && <small id="password-guidance">Use at least 12 characters.</small>}
      <PendingButton pending={register?'Creating account…':'Signing in…'}>{register?'Create merchant account':'Sign in'}</PendingButton>
    </form>
  </div>
}
