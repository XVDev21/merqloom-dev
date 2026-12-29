// C1-EDIT-1 · signed internal calls for the integrated owner-edit probes. Built from the storefront's call() in
// apps/storefront/src/app/store/account/ownership.ts at 42cf032: the same payload, MAC and header. The claims carry every
// field (purpose, session, cart, edit fields), and the body is '{}'. Secrets come from the environment; nothing is printed.
import { createHmac, randomBytes } from 'node:crypto'

const hex64 = /^[a-f0-9]{64}$/

export function probeConfig(env) {
  const { MERQLOOM_C1_BINDING_SECRET: secret, MERQLOOM_C1_BINDING_ISSUER: issuer,
    MERQLOOM_C1_BINDING_STORE: store, MERQLOOM_C1_BINDING_CHANNEL: channel } = env
  if (!secret || !hex64.test(secret) || !issuer || !store || !channel) throw new Error('the binding settings are incomplete')
  return { secret, issuer, store, channel }
}

// The Authorization value for one purpose. The nonce is fresh each call; exp is now + 45 seconds, as in the storefront.
export function sign(config, claims, now = Date.now()) {
  const payload = 'v1.' + Buffer.from(JSON.stringify({ iss: config.issuer, aud: 'merqloom:buyer', store: config.store,
    channel: config.channel, nonce: randomBytes(32).toString('hex'), exp: Math.floor(now / 1000) + 45, ...claims })).toString('base64url')
  const mac = createHmac('sha256', Buffer.from(config.secret, 'hex')).update(payload).digest('hex')
  return `Merqloom-Buyer ${payload}.${mac}`
}

// POST {backend}/internal/buyer/<route>. Returns the status and parsed JSON body (or null). Never throws on a refusal.
export async function callRoute(config, backend, route, claims, { timeoutMs = 20000 } = {}) {
  const response = await fetch(new URL('/internal/buyer/' + route, backend), {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
    headers: { 'content-type': 'application/json', authorization: sign(config, claims) }, body: '{}',
  })
  const body = await response.json().catch(() => null)
  return { status: response.status, body }
}
