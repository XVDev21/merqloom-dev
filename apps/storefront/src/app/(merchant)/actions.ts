'use server'

import { merchantEntryElsewhere } from '../entry-guard'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { enterApplicant, leaveApplicant, readApplicant, saveActivation } from './session'
import { merchantReturn } from '../(access)/sign-in/return-path'

function leavePrivateView(destination:string):never {
  // HTTP no-store alone does not evict Next's in-memory history after an action redirect.
  revalidatePath('/onboarding','layout')
  redirect(destination)
}

export async function submitApplicant(register:boolean, form:FormData) {
  const email = form.get('email')
  const password = form.get('password')
  // The protected page that sent the visitor here, if it is one of ours.
  const back = merchantReturn(form.get('return'))
  // No second sign-in or sign-up over a current merchant session, even from a form left open in another tab.
  if (await readApplicant().catch(() => null)) redirect(back ?? '/onboarding')
  // SESSION + TOAST v1: nor over a shopper or supplier session.
  const elsewhere = await merchantEntryElsewhere()
  if (elsewhere) redirect(elsewhere)
  // One entry page: a failed submission returns to it in the mode the user submitted from.
  const failed = (error:string) => '/sign-in?' + new URLSearchParams({...(register && {mode:'create'}), ...(back && {return:back}), error})
  if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    || typeof password !== 'string' || password.length > 128 || password.length < (register ? 12 : 1)) redirect(failed('fields'))
  let accepted:boolean
  try { accepted = await enterApplicant(email.trim().toLowerCase(),password,register) }
  catch { redirect(failed('service')) }
  redirect(accepted ? back ?? '/onboarding' : failed('credentials'))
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
    case 'saved': redirect('/onboarding')
    case 'unavailable':
    case 'expired': leavePrivateView('/onboarding')
    case 'signed-out': leavePrivateView('/sign-in')
    case 'conflict': return {error:'conflict',input,revision:result.current.revision,currentName:result.current.name}
    case 'invalid':
    case 'service': return {error:result.status,input}
  }
}

import { postPresentation, presentationEnabled, readPresentation } from './session'
import { decode, exact, normalizeText } from './onboarding/presentation/view'
import type { PresentationFeedback } from './onboarding/presentation/presentation-form'

export async function submitPresentation(_previous:PresentationFeedback, form:FormData):Promise<PresentationFeedback> {
  if (!presentationEnabled()) redirect('/onboarding')
  const expired = '/onboarding/presentation?expired=1'
  const live = await readPresentation(false).catch(()=>null)
  if (!live) return {error:'service'}
  if (live.status === 'signed-out' || live.status === 'expired') leavePrivateView(expired)
  if (live.status !== 'assigned') leavePrivateView('/onboarding')
  const fields = ['tagline','introduction','preset','revision','intent']
  // Hydrated forms can retain React's action metadata. Only the explicitly selected draft fields go to Medusa.
  const unexpected = [...form.keys()].some(key=>!key.startsWith('$ACTION_') && !fields.includes(key))
  if (unexpected || fields.some(key=>form.getAll(key).length !== 1 || typeof form.get(key) !== 'string'))
    return {error:'invalid',field:'form'}
  const input = {tagline:String(form.get('tagline')), introduction:String(form.get('introduction')), preset:'sage' as const}
  const tagline = normalizeText(input.tagline,false)
  const introduction = normalizeText(input.introduction,true)
  const revision = String(form.get('revision'))
  const intent = form.get('intent')
  if (tagline === null) return {error:'invalid',field:'tagline',input}
  if (introduction === null) return {error:'invalid',field:'introduction',input}
  if (!/^(0|[1-9]\d{0,9})$/.test(revision) || Number(revision)>2147483646 || form.get('preset') !== 'sage' || !['save','preview'].includes(String(intent)))
    return {error:'invalid',field:'form',input}
  const response = await postPresentation({tagline,introduction,preset:'sage',revision:Number(revision)}).catch(()=>undefined)
  if (response === null || response?.status === 401) leavePrivateView(expired)
  if (response?.status === 403) leavePrivateView('/onboarding')
  try {
    const body:unknown = await response?.json()
    if (response?.status === 409 && exact(body,'code current') && body.code === 'STALE_PRESENTATION') {
      const current = decode(body.current,false)
      if (current.status === 'assigned') return {error:'conflict',current,input}
    }
    if (response?.status !== 200) return {error:'service',input}
    const saved = decode(body,false)
    if (saved.status !== 'assigned' || saved.tagline !== tagline || saved.introduction !== introduction)
      return {error:'service',input}
  } catch { return {error:'service',input} }
  redirect(intent === 'preview' ? '/onboarding/preview' : '/onboarding/presentation?saved=1')
}

export async function submitPublication(seal:string,prior:string|undefined,form:FormData):Promise<void> {
  const {sendPublication} = await import('./session')
  const result = await sendPublication(seal,prior,form).catch(()=>'service')
  if (result === 'signed-out' || result === 'expired') leavePrivateView('/sign-in')
  const base = '/onboarding/publish'
  if (!/^[a-f0-9]{64}$/.test(result)) {
    const error = ['invalid','missing','unavailable'].includes(result) ? result : 'service'
    leavePrivateView(base+'?error='+error)
  }
  const target = form.get('action') === 'restore' ? '/versions/'+String(form.get('number')) : ''
  leavePrivateView(base+target+'?attempt='+result)
}

import type { QuoteFeedback } from './onboarding/quote/view'

// Quote request (C3). Feedback returns the typed input for 400, 413 and 429; every other outcome moves to a fresh status page.
export async function submitQuote(prior:string|undefined,_previous:QuoteFeedback,form:FormData):Promise<QuoteFeedback> {
  const {sendQuote} = await import('./session')
  const result = await sendQuote(prior,form).catch(()=>({kind:'service' as const}))
  const page = '/onboarding/quote'
  switch (result.kind) {
    case 'feedback': return result.feedback
    case 'done': leavePrivateView(page)
    case 'conflict': leavePrivateView(page+'?notice=conflict')
    case 'uncertain': leavePrivateView(page+'?attempt='+result.handle)
    case 'signed-out': leavePrivateView('/sign-in')
    // Nothing was written. The status page reads the session and the service again and shows the matching problem panel
    // (expired, unavailable or service), so no notice is needed here.
    case 'expired':
    case 'unavailable':
    case 'service': leavePrivateView(page)
  }
}

export async function withdrawQuote(form:FormData):Promise<void> {
  const {sendQuoteWithdrawal} = await import('./session')
  const result = await sendQuoteWithdrawal(form).catch(()=>'reload' as const)
  if (result === 'signed-out') leavePrivateView('/sign-in')
  leavePrivateView('/onboarding/quote'+(result === 'conflict' ? '?notice=withdraw-conflict' : ''))
}
