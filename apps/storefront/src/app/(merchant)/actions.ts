'use server'

import { redirect } from 'next/navigation'
import { enterApplicant, leaveApplicant, saveActivation } from './session'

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

export type ShopNameFeedback = {
  error?:'invalid' | 'service' | 'conflict'
  input?:string
  currentName?:string | null
  revision?:number
}

export async function submitShopName(_previous:ShopNameFeedback, form:FormData):Promise<ShopNameFeedback> {
  const name = form.get('name')
  const revision = form.get('revision')
  const input = typeof name === 'string' ? name.slice(0,80) : ''
  if (typeof name !== 'string' || name.length > 80 || typeof revision !== 'string' || !/^\d{1,10}$/.test(revision)) {
    return {error:'invalid',input}
  }
  const result = await saveActivation(name,Number(revision)).catch(() => ({status:'service' as const}))
  switch (result.status) {
    case 'saved':
    case 'unavailable':
    case 'expired': redirect('/onboarding')
    case 'signed-out': redirect('/sign-in')
    case 'conflict': return {error:'conflict',input,revision:result.current.revision,currentName:result.current.name}
    case 'invalid':
    case 'service': return {error:result.status,input}
  }
}
