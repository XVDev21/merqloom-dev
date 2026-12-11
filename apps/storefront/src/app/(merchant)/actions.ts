'use server'

import { redirect } from 'next/navigation'
import { enterApplicant, leaveApplicant } from './session'

export async function submitApplicant(register:boolean, form:FormData) {
  const email = form.get('email')
  const password = form.get('password')
  const path = register ? '/start' : '/sign-in'
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    || typeof password !== 'string' || password.length > 128 || password.length < (register ? 12 : 1)) redirect(path+'?error=fields')
  let accepted:boolean
  try { accepted = await enterApplicant(email.trim().toLowerCase(),password,register) }
  catch { redirect(path+'?error=service') }
  redirect(accepted ? '/onboarding' : path+'?error=credentials')
}

export async function signOutApplicant() {
  try { await leaveApplicant() } catch { redirect('/onboarding?error=logout') }
  redirect('/sign-in')
}
