import { AbstractAuthModuleProvider, MedusaError, ModuleProvider, Modules } from '@medusajs/framework/utils'
import type { AuthenticationInput, AuthenticationResponse, AuthIdentityProviderService } from '@medusajs/framework/types'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createRequire } from 'node:module'

// MG v1 (docs/handoffs/MERCHANT-GOOGLE.md, "Merchant exchange"). The storefront's pinned Auth0 SDK validates the
// merchant OIDC login. Only then does it send this one-use signed assertion server-to-server. This provider never
// verifies an ID token. It checks the assertion and the shared nonce fence, then native Medusa issues the token.

export type MerchantGoogleSettings = { issuer:string; connection:string; secret:string; redisUrl:string }
export type MerchantGoogleClaims = {
  v:1; aud:string; iss:string; sub:string; email:string; email_verified:true
  intent:'login' | 'register'; nonce:string; iat:number; exp:number
}

export const merchantGoogleAudience = 'merqloom:merchant-applicant'
const host = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/

// Off unless the switch and every backend setting are present and well formed. Partial configuration is off.
export function merchantGoogleSettings(env: Record<string, string | undefined> = process.env): MerchantGoogleSettings | null {
  if (env.MERQLOOM_MERCHANT_GOOGLE !== 'yes') return null
  const domain = env.AUTH0_DOMAIN?.trim() ?? ''
  const connection = env.MERQLOOM_AUTH0_GOOGLE_CONNECTION?.trim() ?? ''
  const secret = env.MERQLOOM_MERCHANT_ASSERTION_SECRET?.trim() ?? ''
  const redisUrl = env.REDIS_URL?.trim() ?? ''
  if (!host.test(domain) || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(connection) || !/^[a-f0-9]{64}$/.test(secret) ||
      !/^rediss?:\/\/\S+$/.test(redisUrl)) return null
  return { issuer:`https://${domain}/`, connection, secret, redisUrl }
}

const sealed = /^v1\.([A-Za-z0-9_-]{1,1800})\.([a-f0-9]{64})$/
const fields = ['aud', 'email', 'email_verified', 'exp', 'iat', 'intent', 'iss', 'nonce', 'sub', 'v']
// Auth0 prefixes social subjects with the provider strategy, independent of the connection's display name.
const googleSubject = /^google-oauth2\|[\x21-\x7e]{1,150}$/
const email = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

// The exact signed claim set for this intent, or null. Times are Unix seconds: accepted up to and including exp,
// at most 30 s of lifetime, and an issue time at most 5 s ahead of this server's clock.
export function verifyAssertion(raw: unknown, settings: MerchantGoogleSettings, intent: 'login' | 'register', now: number):
  MerchantGoogleClaims | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  const match = sealed.exec(raw)
  if (!match) return null
  const expected = createHmac('sha256', Buffer.from(settings.secret, 'hex')).update('v1.' + match[1], 'utf8').digest()
  const given = Buffer.from(match[2], 'hex')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let parsed: unknown
  try { parsed = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8')) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const claims = parsed as Record<string, unknown>
  const keys = Object.keys(claims).sort()
  if (keys.length !== fields.length || keys.some((key, index) => key !== fields[index])) return null
  const { v, aud, iss, sub, email:address, email_verified:verified, intent:requested, nonce, iat, exp } = claims
  if (v !== 1 || aud !== merchantGoogleAudience || iss !== settings.issuer || requested !== intent || verified !== true) return null
  if (typeof sub !== 'string' || !googleSubject.test(sub)) return null
  if (typeof address !== 'string' || address.length > 254 || !email.test(address)) return null
  if (typeof nonce !== 'string' || !/^[a-f0-9]{64}$/.test(nonce)) return null
  if (!Number.isSafeInteger(iat) || !Number.isSafeInteger(exp)) return null
  const issued = iat as number
  const expires = exp as number
  if (expires <= issued || expires - issued > 30 || issued > now + 5 || now > expires) return null
  return claims as MerchantGoogleClaims
}

type Redis = { connect():Promise<unknown>; destroy():void; sendCommand(args:string[]):Promise<unknown>; on(event:string, listener:() => void):unknown }
let redis: Promise<Redis> | undefined

function within<T>(promise: Promise<T>, ms: number) {
  let timer: NodeJS.Timeout | undefined
  return Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms) })])
    .finally(() => clearTimeout(timer))
}

// The framework's own Redis client, on the deployment's REDIS_URL: no new dependency and no global module change.
// Offline commands fail at once instead of queueing, so storage trouble always refuses the exchange.
function nonceStore(url: string) {
  if (!redis) {
    const { createClient } = createRequire(require.resolve('@medusajs/framework'))('redis') as
      { createClient(options:object):Redis }
    const client = createClient({ url, disableOfflineQueue:true,
      socket:{ connectTimeout:2000, reconnectStrategy:(retries: number) => Math.min(200 * (retries + 1), 2000) } })
    client.on('error', () => {})
    const pending = within(client.connect(), 2500).then(() => client)
    pending.catch(() => {
      if (redis === pending) redis = undefined
      try { client.destroy() } catch { /* already closed */ }
    })
    redis = pending
  }
  return redis
}

// Atomically marks the nonce used for longer than the whole window in which its assertion could be accepted.
async function consumeOnce(settings: MerchantGoogleSettings, claims: MerchantGoogleClaims, now: number) {
  try {
    const store = await nonceStore(settings.redisUrl)
    const ttl = String(Math.max(1, claims.exp + 6 - now) * 1000)
    const reply = await within(store.sendCommand(['SET', 'merqloom:merchant-google:nonce:' + claims.nonce, '1', 'NX', 'PX', ttl]), 2000)
    return reply === 'OK'
  } catch {
    return false
  }
}

// Constant answers. "Registration required" is reachable only with a valid, freshly consumed assertion.
const refused = { success:false, error:'Authentication failed' }
const unregistered = { success:false, error:'Registration required' }

class MerchantGoogleAuth extends AbstractAuthModuleProvider {
  static identifier = 'merchant-google'
  static DISPLAY_NAME = 'Merchant Google'
  protected readonly settings_: MerchantGoogleSettings

  static validateOptions(options: Record<string, unknown>) {
    const { issuer, connection, secret, redisUrl } = options
    if (typeof issuer !== 'string' || typeof connection !== 'string' || typeof secret !== 'string' || typeof redisUrl !== 'string' ||
        !/^https:\/\/[^/]+\/$/.test(issuer) || !/^[a-f0-9]{64}$/.test(secret)) {
      throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Merchant Google settings are incomplete')
    }
  }

  constructor(_container: Record<string, unknown>, options: MerchantGoogleSettings) {
    super()
    this.settings_ = options
  }

  async authenticate(data: AuthenticationInput, service: AuthIdentityProviderService): Promise<AuthenticationResponse> {
    return this.exchange(data, service, 'login')
  }

  async register(data: AuthenticationInput, service: AuthIdentityProviderService): Promise<AuthenticationResponse> {
    return this.exchange(data, service, 'register')
  }

  async validateCallback(): Promise<AuthenticationResponse> {
    return refused
  }

  private async exchange(data: AuthenticationInput, service: AuthIdentityProviderService, intent: 'login' | 'register'):
    Promise<AuthenticationResponse> {
    const now = Math.floor(Date.now() / 1000)
    const claims = verifyAssertion((data.body as { assertion?: unknown } | undefined)?.assertion, this.settings_, intent, now)
    if (!claims || !await consumeOnce(this.settings_, claims, now)) return refused
    // A merchant-only namespace: the verified issuer and stable Google subject. Email never selects an identity.
    const entity_id = claims.iss + claims.sub
    try {
      return { success:true, authIdentity:await service.retrieve({ entity_id }) }
    } catch (error) {
      if ((error as { type?: string }).type !== MedusaError.Types.NOT_FOUND) return refused
    }
    if (intent === 'login') return unregistered
    try {
      return { success:true, authIdentity:await service.create({ entity_id,
        provider_metadata:{ issuer:claims.iss, connection:this.settings_.connection }, user_metadata:{ email:claims.email } }) }
    } catch {
      // A concurrent registration of the same subject committed first; converge on that identity.
      try { return { success:true, authIdentity:await service.retrieve({ entity_id }) } } catch { return refused }
    }
  }
}

export default ModuleProvider(Modules.AUTH, { services:[MerchantGoogleAuth] })
