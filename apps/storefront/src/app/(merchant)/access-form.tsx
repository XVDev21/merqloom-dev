import Link from 'next/link'
import { redirect } from 'next/navigation'
import { readApplicant } from './session'
import { submitApplicant } from './actions'
import PendingButton from '../store/pending-button'
import { merchantGoogleEnabled } from './google-config'
import styles from './merchant.module.css'

export async function AccessForm({ register=false,error }: { register?:boolean;error?:string }) {
  const current = await readApplicant().catch(()=>undefined)
  if (current) redirect('/onboarding')
  const google = merchantGoogleEnabled()
  const message = error === 'service' || current === undefined ? 'Merchant access is temporarily unavailable. Please try again.'
    : error === 'fields' ? 'Enter a valid email address and password.'
    : error === 'google' ? 'Google sign-in could not be completed. If you registered with a password, sign in with it.'
    : error === 'cancelled' ? 'Google sign-in was cancelled. You can try again.'
    : error === 'unavailable' ? 'Google sign-in is unavailable right now. You can still use your email and password.'
    : error === 'start-required' && !register ? 'To use Google for the first time, create a merchant account.'
    : error && (register ? 'Registration could not be completed. If you already have an account, sign in to resume setup.' : 'Check your email and password and try again.')
  return <>
    <h1>{register ? 'Start your shop.' : 'Merchant sign-in'}</h1>
    <p>{register ? 'Create a merchant account to begin assisted shop setup. An operator will need to connect your store before you can manage it.' : 'Sign in to check your shop setup.'}</p>
    {message && <p role="alert">{message}</p>}
    <div className={styles.social}>
      {google
        ? <a href={register ? '/merchant-auth/register' : '/merchant-auth/login'}>Continue with Google</a>
        : <button type="button" disabled>Continue with Google <small>Unavailable</small></button>}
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
    <Link href={register?'/sign-in':'/start'}>{register?'Already registered? Sign in':'Create a merchant account'}</Link>
  </>
}
