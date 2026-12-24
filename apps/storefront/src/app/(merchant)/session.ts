import 'server-only'
import type { Intent, Publication } from './onboarding/publish/view'
import { parseSetupView, type SetupView } from './onboarding/setup-view'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { cookies } from 'next/headers'
import { sessionRedis } from '../store/session'

export const applicantCookie = 'merqloom_applicant'
const cookieName = applicantCookie
const key = (id: string) => 'merqloom:applicant:session:' + id
// Marks a session that Google opened, so turning merchant Google off can end it with the fixed message.
const googleKey = (id: string) => key(id) + ':google'
const valid = (value?: string): value is string => !!value && /^[a-f0-9]{64}$/.test(value)
const ttl = 1800
type Applicant = { id:string; email:string }
type AssignedShop = { status:'assigned'; email:string; storeName:string; name:string | null; revision:number }
type Activation = (AssignedShop & { setup?: Extract<SetupView,{status:'assigned'}> }) | { status:'waiting' | 'unavailable'; email:string }
const activationPath = '/merchant/applicant/activation'

async function request(path:string, method:string, token?:string, body?:object) {
  return fetch(new URL(path, process.env.MEDUSA_BACKEND_URL), {
    method, cache:'no-store', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{ ...(token && {authorization:'Bearer ' + token}), ...(body && {'content-type':'application/json'}) },
    ...(body && {body:JSON.stringify(body)}),
  })
}

async function authenticatedApplicant(token:string): Promise<Applicant | null> {
  const response = await request('/merchant/applicant','GET',token)
  if ([401,403].includes(response.status)) return null
  if (!response.ok) throw new Error('Applicant service unavailable')
  const { applicant } = await response.json()
  return applicant?.id && applicant?.email ? applicant : null
}

async function applicantSession() {
  const id = (await cookies()).get(cookieName)?.value
  if (!id) return {status:'signed-out' as const}
  if (!valid(id)) return {status:'expired' as const}
  const token = await sessionRedis().get(key(id))
  return token ? {status:'active' as const,token,id} : {status:'expired' as const}
}

export async function readApplicant() {
  const session = await applicantSession()
  return session.status === 'active' ? authenticatedApplicant(session.token) : null
}

export function setupProofEnabled() {
  return process.env.MERQLOOM_BOOTSTRAP_PROFILE === 'commercial' && process.env.MERQLOOM_C2_SETUP_PROOF === 'yes'
}

export async function readActivation(mode:'overview' | 'edit' = 'overview'):Promise<Activation | {status:'signed-out' | 'expired' | 'setup-failed'}> {
  const session = await applicantSession()
  if (session.status !== 'active') return session
  const response = await request(activationPath,'GET',session.token)
  if ([401,403].includes(response.status)) return {status:'expired'}
  if (!response.ok) throw new Error('Activation unavailable')
  const activation:Activation = await response.json()
  if ('setup' in activation) throw new Error('Unexpected activation payload')
  // Editing depends on live activation alone, including no-JS validation and conflict returns.
  if (activation.status !== 'assigned' || mode === 'edit' || !setupProofEnabled()) return activation

  // Use the same verified session for both reads. Discard earlier details if access changed.
  // A failed readiness read must not remove the exit or carry any private data into recovery.
  const retry = {status:'setup-failed' as const}
  const responseSetup = await request('/merchant/applicant/setup','GET',session.token).catch(()=>null)
  if (responseSetup?.status === 401) return {status:'expired'}
  if (responseSetup?.status !== 200) return retry
  const setup = parseSetupView(await responseSetup.json().catch(()=>null))
  if (!setup) return retry
  if (setup.status !== 'assigned') return {status:setup.status,email:activation.email}
  if (setup.revision !== activation.revision || (setup.steps[0].state === 'done') !== !!activation.name) {
    return retry
  }
  return {...activation,setup}
}

export async function saveActivation(name:string, revision:number) {
  const session = await applicantSession()
  if (session.status !== 'active') return session.status === 'expired' ? {status:'expired' as const} : {status:'signed-out' as const}
  const response = await request(activationPath,'POST',session.token,{name,revision})
  if (response.status === 401) return {status:'expired' as const}
  if (response.status === 403) return {status:'unavailable' as const}
  if (response.status === 400) return {status:'invalid' as const}
  if (response.status === 409) {
    const { current }:{current:AssignedShop} = await response.json()
    return {status:'conflict' as const,current}
  }
  if (!response.ok) throw new Error('Activation unavailable')
  return {status:'saved' as const}
}

export async function enterApplicant(email:string,password:string,register:boolean) {
  const endpoint = '/auth/merchant_applicant/merchant-emailpass'
  const credentials = {email,password}
  let response = await request(register ? endpoint+'/register' : endpoint,'POST',undefined,credentials)
  if ([400,401,403,409,422].includes(response.status)) return false
  if (!response.ok) throw new Error('Authentication unavailable')
  let {token} = await response.json()
  if (typeof token !== 'string') return false

  // Finish an interrupted registration using the verified credential's identity.
  if (!await authenticatedApplicant(token)) {
    response = await request('/merchant/applicant','POST',token)
    if (!response.ok) throw new Error('Applicant setup unavailable')
    response = await request(endpoint,'POST',undefined,credentials)
    if (!response.ok) throw new Error('Authentication unavailable')
    token = (await response.json()).token
    if (typeof token !== 'string' || !await authenticatedApplicant(token)) return false
  }

  const jar = await cookies()
  const id = await openApplicantSession(token,jar.get(cookieName)?.value)
  jar.set(cookieName,id,applicantCookieOptions())
  return true
}

// Exchanges a confirmed native applicant token for a new opaque session id and ends the previous one atomically.
export async function openApplicantSession(token:string, previous?:string, method:'password' | 'google' = 'password') {
  const id = randomBytes(32).toString('hex')
  const transaction = sessionRedis().multi().set(key(id),token,'EX',ttl)
  if (method === 'google') transaction.set(googleKey(id),'1','EX',ttl)
  if (valid(previous)) transaction.del(key(previous),googleKey(previous))
  const result = await transaction.exec()
  if (!result || result.some(([error])=>error)) throw new Error('Session unavailable')
  return id
}

export function applicantCookieOptions() {
  return {httpOnly:true,secure:process.env.MERQLOOM_LOOPBACK_HTTP !== 'true',sameSite:'lax' as const,path:'/',maxAge:ttl}
}

export async function googleSession(id?:string) {
  return valid(id) && await sessionRedis().exists(googleKey(id)) === 1
}

export async function endApplicantSession(id?:string) {
  if (valid(id)) await sessionRedis().del(key(id),googleKey(id))
}

// For route handlers that hold the request cookie directly: is this browser already a live applicant?
export async function applicantSignedIn(id?:string) {
  if (!valid(id)) return false
  const token = await sessionRedis().get(key(id))
  return token ? !!await authenticatedApplicant(token) : false
}

// MG v1: the native register exchange resumes a known Google identity or creates an unknown one, then the applicant
// is confirmed with a fresh native token, exactly like an interrupted password registration. Each exchange needs its
// own one-use assertion, so the caller supplies a factory. Returns null when the backend refuses.
export async function exchangeGoogleApplicant(assertion:() => string) {
  const endpoint = '/auth/merchant_applicant/merchant-google/register'
  const exchange = async () => {
    const response = await request(endpoint,'POST',undefined,{assertion:assertion()})
    if ([400,401,403,404].includes(response.status)) return null
    if (!response.ok) throw new Error('Authentication unavailable')
    const {token} = await response.json()
    return typeof token === 'string' ? token : null
  }
  let token = await exchange()
  if (!token) return null
  if (!await authenticatedApplicant(token)) {
    const response = await request('/merchant/applicant','POST',token)
    if (!response.ok) throw new Error('Applicant setup unavailable')
    token = await exchange()
    if (!token || !await authenticatedApplicant(token)) return null
  }
  return token
}

export async function leaveApplicant() {
  const jar = await cookies()
  await endApplicantSession(jar.get(cookieName)?.value)
  jar.delete(cookieName)
}

export function presentationEnabled() {
  return setupProofEnabled() && process.env.MERQLOOM_C2_PRESENTATION_PROOF === 'yes'
}

export async function readPresentation(preview:boolean, expected?:AssignedShop) {
  if (!presentationEnabled()) return {status:'disabled' as const}
  const session = await applicantSession()
  if (session.status !== 'active') return session
  const response = await request('/merchant/applicant/'+(preview?'preview':'presentation'),'GET',session.token)
  if (response.status === 401) return {status:'expired' as const}
  if (response.status === 403) return {status:'unavailable' as const}
  if (response.status !== 200) throw new Error('Presentation unavailable')
  const {decode} = await import('./onboarding/presentation/view')
  const view = decode(await response.json(),preview)
  if (view.status !== 'assigned') return view
  const activation = expected ?? await readActivation('edit')
  if (activation.status !== 'assigned') {
    return {status:activation.status === 'expired' ? 'expired' as const : 'unavailable' as const}
  }
  if (!('name' in activation) || activation.name !== view.name || activation.revision !== view.nameRevision)
    throw new Error('Presentation changed')
  return view
}

export async function postPresentation(body:{revision:number;tagline:string;introduction:string;preset:'sage'}) {
  if (!presentationEnabled()) return null
  const session = await applicantSession()
  if (session.status !== 'active') return null
  return request('/merchant/applicant/presentation','POST',session.token,body)
}


export function publicationEnabled() {
  return presentationEnabled() && process.env.MERQLOOM_C2_PUBLICATION_PROOF === 'yes'
}

const endpoint = '/merchant/applicant/publication'
type Feedback = {
  intent:Intent
  notice:ReturnType<typeof import('./onboarding/publish/view').outcome> | 'service'
}

function attemptKey(id:string,handle:string) {
  return 'merqloom:applicant:publication:'+id+':'+handle
}

// Only the confirmation tag is bound to the server action. Never serialize the session.
function confirmation(id:string,intent:Intent,handle?:string) {
  return createHmac('sha256',id).update(JSON.stringify([intent,handle])).digest('hex')
}

async function previous(id:string,handle?:string):Promise<Feedback | undefined> {
  if (!valid(handle)) return
  const value = await sessionRedis().get(attemptKey(id,handle))
  return value ? JSON.parse(value) : undefined
}

function feedback(view:Publication,record?:Feedback,number?:number) {
  if (!record) return {}
  const {intent,notice} = record
  if ((intent.action === 'restore' ? intent.number : undefined) !== number) return {}
  if (notice === 'service') return {notice,retry:intent}
  if (notice !== 'published' && notice !== 'restored') return {notice}
  if (view.liveRevision > intent.liveRevision+1) return {notice:'historical' as const}
  if (view.live?.number !== intent.liveRevision+1 || view.live.source !== intent.action
    || view.live.restoredFrom !== (number ?? null)) throw new Error('Inconsistent receipt')
  return {notice}
}

export async function publicationPage(number?:number,handle?:string) {
  if (!publicationEnabled()) return {status:'disabled' as const}
  const session = await applicantSession()
  if (session.status !== 'active') return session
  const {id,token} = session
  const {decodeOverview,decodeDetail,readPublicationJson,verifySnapshot} = await import('./onboarding/publish/view')
  const get = async (path:string) => {
    const response = await request(path,'GET',token)
    if (response.status === 401) return {status:'expired' as const}
    if (response.status === 403) return {status:'unavailable' as const}
    if (response.status === 404 && path !== endpoint) return {status:'missing' as const}
    if (response.status !== 200) throw new Error('Publication unavailable')
    return {status:'ok' as const,body:await readPublicationJson(response)}
  }
  let snapshot
  if (number !== undefined) {
    if (!Number.isSafeInteger(number) || number < 1 || number > 2147483647) return {status:'missing' as const}
    const result = await get(endpoint+'/'+number)
    if (result.status !== 'ok') return result
    snapshot = decodeDetail(result.body,number)
  }
  const result = await get(endpoint)
  if (result.status !== 'ok') return result
  const view = decodeOverview(result.body)
  if (view.status !== 'assigned') return view
  if (snapshot) verifySnapshot(view,snapshot)
  const {notice,retry} = feedback(view,await previous(id,handle),number)
  if (await sessionRedis().get(key(id)) !== token) return {status:'expired' as const}
  const common = {requestId:randomUUID(),liveRevision:view.liveRevision}
  const intent:Intent = retry ?? (snapshot
    ? {action:'restore',...common,number:snapshot.number}
    : {action:'publish',...common,nameRevision:view.draft.nameRevision,draftRevision:view.draft.revision})
  const seal = confirmation(id,intent,retry ? handle : undefined)
  return {status:'ready' as const,view,snapshot,intent,seal,notice,retry}
}

export async function publicationStatus(draft:Publication['draft']) {
  const page = await publicationPage()
  if (page.status !== 'ready') return page
  const saved = page.view.draft
  if (Object.keys(saved).some(k=>saved[k as keyof typeof saved] !== draft[k as keyof typeof saved]))
    throw new Error('Review changed')
  const {liveStatus} = await import('./onboarding/publish/view')
  return {status:'ready' as const,text:liveStatus(page.view)}
}

// Create the recovery record before sending. A lost reply can never trigger an
// automatic second write. Redis measures the remaining session lifetime atomically.
const reserve = `
  local ttl = redis.call('PTTL',KEYS[1])
  if ttl <= 0 then return 0 end
  redis.call('SET',KEYS[2],ARGV[1],'PX',math.min(ttl,300000))
  return 1`

export async function sendPublication(seal:string,prior:string|undefined,form:FormData) {
  if (!publicationEnabled()) return 'unavailable'
  const session = await applicantSession()
  if (session.status !== 'active') return session.status
  const {id,token} = session
  const {parseIntent,outcome,readPublicationJson} = await import('./onboarding/publish/view')
  let intent:Intent
  try { intent = parseIntent(form) } catch { return 'invalid' }
  if (confirmation(id,intent,prior) !== seal) return 'invalid'
  if (prior !== undefined) {
    const record = await previous(id,prior)
    if (record?.notice !== 'service' || JSON.stringify(record.intent) !== JSON.stringify(intent)) return 'invalid'
  }
  const handle = randomBytes(32).toString('hex')
  const redis = sessionRedis()
  const slot = attemptKey(id,handle)
  if (!await redis.eval(reserve,2,key(id),slot,JSON.stringify({intent,notice:'service'}))) return 'expired'
  try {
    const response = await request(endpoint,'POST',token,intent)
    if (response.status === 401) return 'expired'
    if (response.status === 403) return 'unavailable'
    if (response.status === 404) return 'missing'
    if ([400,413].includes(response.status)) return 'invalid'
    const notice = outcome(intent,response.status,await readPublicationJson(response))
    if (!await redis.set(slot,JSON.stringify({intent,notice}),'KEEPTTL','XX')) return 'expired'
  } catch {
    // The provisional record still holds the exact original submission.
  }
  return handle
}

// C3 quote request (docs/handoffs/C3-PLATFORM.md with Amendment 1). The view is read fresh on every page load.
// Only an uncertain submission is kept in Redis: scoped to this session and to one random, non-authorizing handle,
// and never longer than five minutes or the session itself.
export function quoteEnabled() {
  return process.env.MERQLOOM_BOOTSTRAP_PROFILE === 'commercial' && process.env.MERQLOOM_C3_QUOTE_PROOF === 'yes'
}
const quoteEndpoint = '/merchant/applicant/quote-request'
const quoteSlot = (id:string,handle:string) => 'merqloom:applicant:quote:'+id+':'+handle

async function readQuote(token:string) {
  const response = await request(quoteEndpoint,'GET',token)
  if (response.status === 401) return {status:'expired' as const}
  if (response.status === 403) return {status:'unavailable' as const}
  if (response.status !== 200) throw new Error('Quote requests unavailable')
  const {decodeQuoteView} = await import('./onboarding/quote/read')
  return {status:'ready' as const,view:decodeQuoteView(await response.json())}
}

export async function quotePage(handle?:string) {
  if (!quoteEnabled()) return {status:'disabled' as const}
  const session = await applicantSession()
  if (session.status !== 'active') return session
  const result = await readQuote(session.token)
  if (result.status !== 'ready') return result
  if (!valid(handle)) return {...result,retry:undefined}
  const {readStoredInput} = await import('./onboarding/quote/read')
  const slot = quoteSlot(session.id,handle)
  const retry = readStoredInput(await sessionRedis().get(slot))
  // The request landed: the status is the answer and the retry record has no further use.
  if (result.view.state === 'open' || result.view.state === 'contacted') {
    await sessionRedis().del(slot)
    return {...result,retry:undefined}
  }
  return {...result,retry}
}

export async function quoteSummaryView() {
  if (!quoteEnabled()) return null
  const session = await applicantSession()
  if (session.status !== 'active') return null
  const result = await readQuote(session.token)
  return result.status === 'ready' ? result.view : null
}

export async function sendQuote(prior:string|undefined,form:FormData) {
  const {readQuoteForm,quoteBody,quoteBodyTooLarge,submitOutcome} = await import('./onboarding/quote/read')
  if (!quoteEnabled()) return {kind:'service' as const}
  const session = await applicantSession()
  if (session.status === 'signed-out') return {kind:'signed-out' as const}
  if (session.status !== 'active') return {kind:'expired' as const}
  const {id,token} = session
  const redis = sessionRedis()
  const forget = async (...slots:(string|undefined)[]) => {
    const keys = slots.filter(valid).map(handle=>quoteSlot(id,handle))
    if (keys.length) await redis.del(...keys)
  }
  const {ok,input} = readQuoteForm(form)
  if (!ok) return {kind:'feedback' as const,feedback:{error:'invalid' as const,fields:['form'],input}}
  if (quoteBodyTooLarge(input)) return {kind:'feedback' as const,feedback:{error:'large' as const,input}}
  // The record exists before the request is sent, so a lost reply can always be retried with the same key.
  const handle = randomBytes(32).toString('hex')
  if (!await redis.eval(reserve,2,key(id),quoteSlot(id,handle),JSON.stringify(input))) return {kind:'expired' as const}
  let outcome
  try {
    const response = await request(quoteEndpoint,'POST',token,quoteBody(input))
    let body:unknown
    try { body = await response.json() } catch { body = undefined }
    outcome = submitOutcome(response.status,body,input)
  } catch {
    outcome = {kind:'uncertain' as const}
  }
  if (outcome.kind === 'uncertain') {
    await forget(prior).catch(()=>{})
    return {kind:'uncertain' as const,handle}
  }
  await forget(prior,handle).catch(()=>{})
  if (outcome.kind === 'feedback' && outcome.feedback.error === 'limit') {
    const latest = await readQuote(token).catch(()=>null)
    const view = latest?.status === 'ready' ? latest.view : null
    const nextAt = view && 'nextAt' in view ? view.nextAt : null
    return {kind:'feedback' as const,feedback:{...outcome.feedback,nextAt}}
  }
  return outcome
}

export async function sendQuoteWithdrawal(form:FormData) {
  const {readWithdrawForm} = await import('./onboarding/quote/read')
  if (!quoteEnabled()) return 'reload' as const
  const session = await applicantSession()
  if (session.status === 'signed-out') return 'signed-out' as const
  if (session.status !== 'active') return 'reload' as const
  const body = readWithdrawForm(form)
  if (!body) return 'reload' as const
  const response = await request(quoteEndpoint+'/withdraw','POST',session.token,body).catch(()=>null)
  return response?.status === 409 ? 'conflict' as const : 'reload' as const
}
