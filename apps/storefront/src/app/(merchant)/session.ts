import 'server-only'
import { parseSetupView, type SetupView } from './onboarding/setup-view'
import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { sessionRedis } from '../store/session'

const cookieName = 'merqloom_applicant'
const key = (id: string) => 'merqloom:applicant:session:' + id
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
  return token ? {status:'active' as const,token} : {status:'expired' as const}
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
  const old = jar.get(cookieName)?.value
  const id = randomBytes(32).toString('hex')
  const transaction = sessionRedis().multi().set(key(id),token,'EX',ttl)
  if (valid(old)) transaction.del(key(old))
  const result = await transaction.exec()
  if (!result || result.some(([error])=>error)) throw new Error('Session unavailable')
  jar.set(cookieName,id,{httpOnly:true,secure:process.env.MERQLOOM_LOOPBACK_HTTP !== 'true',sameSite:'lax',path:'/',maxAge:ttl})
  return true
}

export async function leaveApplicant() {
  const jar = await cookies()
  const id = jar.get(cookieName)?.value
  if (valid(id)) await sessionRedis().del(key(id))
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
