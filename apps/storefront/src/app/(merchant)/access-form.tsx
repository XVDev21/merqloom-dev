import Link from 'next/link'
import { redirect } from 'next/navigation'
import { readApplicant } from './session'
import { submitApplicant } from './actions'
import PendingButton from '../store/pending-button'

export async function AccessForm({ register=false,error }: { register?:boolean;error?:string }) {
  const current = await readApplicant().catch(()=>undefined)
  if (current) redirect('/onboarding')
  const message = error === 'service' || current === undefined ? 'Merchant access is temporarily unavailable. Please try again.'
    : error === 'fields' ? 'Enter a valid email address and password.'
    : error && (register ? 'Registration could not be completed. If you already have an account, sign in to resume setup.' : 'Check your email and password and try again.')
  return <>
    <h1>{register ? 'Start your shop.' : 'Merchant sign-in'}</h1>
    <p>{register ? 'Create a merchant account to begin assisted shop setup. An operator will need to connect your store before you can manage it.' : 'Sign in to check your shop setup.'}</p>
    {message && <p role="alert">{message}</p>}
    <form action={submitApplicant.bind(null,register)}>
      <label>Email address<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
      <label>Password<input name="password" type="password" autoComplete={register?'new-password':'current-password'} minLength={register?12:1} maxLength={128} required aria-describedby={register?'password-guidance':undefined} /></label>
      {register && <small id="password-guidance">Use at least 12 characters.</small>}
      <PendingButton pending={register?'Creating account…':'Signing in…'}>{register?'Create merchant account':'Sign in'}</PendingButton>
    </form>
    <Link href={register?'/sign-in':'/start'}>{register?'Already registered? Sign in':'Create a merchant account'}</Link>
  </>
}
