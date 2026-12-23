import 'server-only'

// MG v1 merchant Google settings (docs/handoffs/MERCHANT-GOOGLE.md, Amendment 1). Off unless the explicit switch and
// every merchant-only value are present and well formed. Partial configuration is off, and the entry page then shows
// a disabled Google control while email and password stay usable. Buyer credentials are never read here.
export type MerchantGoogleSettings = {
  origin:URL
  domain:string
  issuer:string
  connection:string
  clientId:string
  clientSecret:string
  secret:string
  assertionSecret:string
}

const host = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const hex64 = /^[a-f0-9]{64}$/

// The configured application origin. HTTPS, or plain HTTP only on an explicit loopback development host.
export function merchantOrigin(env:Record<string,string|undefined> = process.env) {
  const url = URL.parse(env.APP_BASE_URL?.trim() ?? '')
  if (!url || url.href !== url.origin + '/') return null
  if (url.protocol === 'https:') return url
  return env.MERQLOOM_LOOPBACK_HTTP === 'true' && url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) ? url : null
}

export function merchantGoogleSettings(env:Record<string,string|undefined> = process.env): MerchantGoogleSettings | null {
  if (env.MERQLOOM_MERCHANT_GOOGLE !== 'yes') return null
  const origin = merchantOrigin(env)
  const domain = env.AUTH0_DOMAIN?.trim() ?? ''
  const connection = env.MERQLOOM_AUTH0_GOOGLE_CONNECTION?.trim() ?? ''
  const clientId = env.MERQLOOM_MERCHANT_AUTH0_CLIENT_ID?.trim() ?? ''
  const clientSecret = env.MERQLOOM_MERCHANT_AUTH0_CLIENT_SECRET?.trim() ?? ''
  const secret = env.MERQLOOM_MERCHANT_AUTH0_SECRET?.trim() ?? ''
  const assertionSecret = env.MERQLOOM_MERCHANT_ASSERTION_SECRET?.trim() ?? ''
  if (!origin || !host.test(domain) || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(connection) || !/^[\x21-\x7e]{1,128}$/.test(clientId) ||
    !/^[\x21-\x7e]{16,256}$/.test(clientSecret) || !hex64.test(secret) || !hex64.test(assertionSecret) || secret === assertionSecret) {
    return null
  }
  // The merchant application must never share the buyer application's client or session secret.
  if (clientId === env.AUTH0_CLIENT_ID?.trim() || secret === env.AUTH0_SECRET?.trim()) return null
  return { origin, domain, issuer:`https://${domain}/`, connection, clientId, clientSecret, secret, assertionSecret }
}

export function merchantGoogleEnabled(): boolean {
  return merchantGoogleSettings() !== null
}
