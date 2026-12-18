import { loadEnv, defineConfig, MedusaError } from '@medusajs/framework/utils'
import { safeLogger } from './src/lib/safe-logger'

loadEnv(process.env.NODE_ENV || 'development', process.cwd())

const bindingProof = process.env.MERQLOOM_C1_BINDING_PROOF === 'yes'
if (bindingProof) {
  const target = URL.parse(process.env.DATABASE_URL ?? '')
  if (!target || !['postgres:', 'postgresql:'].includes(target.protocol) ||
      !['/c1_buyer_binding_fresh', '/c1_buyer_binding_upgrade'].includes(target.pathname) ||
      process.env.MERQLOOM_C1_BINDING_DATABASE_URL !== process.env.DATABASE_URL) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Buyer binding proof requires an explicit disposable database')
  }
}

module.exports = defineConfig({
  logger: safeLogger,
  modules: [
    { resolve:'./src/modules/supplier' },
    { resolve:'./src/modules/merchant-applicant' },
    ...(bindingProof ? [{ resolve:'./src/modules/buyer-ownership' }] : []),
    { resolve:'@medusajs/medusa/auth', options: { providers: [
      { resolve:'@medusajs/medusa/auth-emailpass', id:'emailpass' },
      { resolve:'./src/providers/merchant-emailpass', id:'merchant-emailpass' },
    ] } },
  ],
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    redisUrl: process.env.REDIS_URL,
    // The local start command binds only to 127.0.0.1 and serves plain HTTP.
    cookieOptions: process.env.MERQLOOM_LOOPBACK_HTTP === 'true'
      ? { secure: false, sameSite: 'lax', httpOnly: true }
      : undefined,
    http: {
      authMethodsPerActor: { customer:['emailpass'], user:['emailpass'], merchant_applicant:['merchant-emailpass'] },
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
    }
  }
})
