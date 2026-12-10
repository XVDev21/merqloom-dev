import 'server-only'
import { randomBytes } from 'node:crypto'
import { cookies } from 'next/headers'
import { sessionRedis } from '../store/session'

const cookieName = 'merqloom_applicant'
const key = (id: string) => 'merqloom:applicant:session:' + id
const valid = (value?: string): value is string => !!value && /^[a-f0-9]{64}$/.test(value)
const ttl = 1800
type Applicant = { id:string; email:string }

async function request(path:string, method:string, token?:string, credentials?:{email:string;password:string}) {
  return fetch(new URL(path, process.env.MEDUSA_BACKEND_URL), {
    method, cache:'no-store', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{ ...(token && {authorization:'Bearer ' + token}), ...(credentials && {'content-type':'application/json'}) },
    ...(credentials && {body:JSON.stringify(credentials)}),
  })
}

async function authenticatedApplicant(token:string): Promise<Applicant | null> {
  const response = await request('/merchant/applicant','GET',token)
  if ([401,403].includes(response.status)) return null
  if (!response.ok) throw new Error('Applicant service unavailable')
  const { applicant } = await response.json()
  return applicant?.id && applicant?.email ? applicant : null
}

export async function readApplicant() {
  const id = (await cookies()).get(cookieName)?.value
  if (!valid(id)) return null
  const token = await sessionRedis().get(key(id))
  return token ? authenticatedApplicant(token) : null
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
