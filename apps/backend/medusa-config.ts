import { loadEnv, defineConfig, MedusaError } from '@medusajs/framework/utils'
import { safeLogger } from './src/lib/safe-logger'
import { merchantGoogleSettings } from './src/providers/merchant-google'
import { c4ProofDatabase, c4ProofRequested } from './src/modules/payment-proof/gate'
import { supplierApplicationProofEnabled } from './src/modules/supplier-application/application'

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
// C1-EDIT-1: the owner edit module (and its guarded migration) loads only on top of the binding and transfer proofs. Asking for it
// in any other combination refuses to start. Without the switch the module and its migration are absent; switching it off later
// keeps its tables and history as they are.
const ownerEditProof = process.env.MERQLOOM_C1_OWNER_EDIT_PROOF === 'yes'
if (ownerEditProof && (!bindingProof || process.env.MERQLOOM_C1_CART_TRANSFER_PROOF !== 'yes' ||
    process.env.MERQLOOM_SUPPLIER_ROUTING_PROOF === 'true')) {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Owner edit proof requires the binding and cart transfer proofs')
}

// C2-P v1: the private presentation draft module (and its guarded migration) loads only alongside the disposable
// setup proof. Requesting it on any other database refuses to start; without both flags the module and table are absent.
const presentationRequested = process.env.MERQLOOM_C2_PRESENTATION_PROOF === 'yes'
if (presentationRequested) {
  const target = URL.parse(process.env.DATABASE_URL ?? '')
  if (!target || !['postgres:', 'postgresql:'].includes(target.protocol) || target.pathname !== '/mq_c2_setup' ||
      process.env.MERQLOOM_BOOTSTRAP_PROFILE !== 'commercial') {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Presentation proof requires the disposable setup proof database')
  }
}
const presentationProof = presentationRequested && process.env.MERQLOOM_C2_SETUP_PROOF === 'yes'
// C2-PUB v1: the publication module (and its guarded migration) loads only with all three disposable proofs. Requesting
// it on any other database, or without the presentation proof, refuses to start.
const publicationRequested = process.env.MERQLOOM_C2_PUBLICATION_PROOF === 'yes'
if (publicationRequested && (!presentationRequested || process.env.MERQLOOM_C2_SETUP_PROOF !== 'yes')) {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Publication proof requires the setup and presentation proofs')
}
const publicationProof = publicationRequested && presentationProof
// C3 v1: the quote request module (and its guarded migration) loads only on the disposable proof database. Requesting
// it anywhere else refuses to start; without the flag the module and table are absent.
const quoteRequested = process.env.MERQLOOM_C3_QUOTE_PROOF === 'yes'
if (quoteRequested) {
  const target = URL.parse(process.env.DATABASE_URL ?? '')
  if (!target || !['postgres:', 'postgresql:'].includes(target.protocol) || target.pathname !== '/mq_c2_setup') {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Quote request proof requires a disposable proof database')
  }
}
// DX-P: supplier applications (and their guarded migration) load only on the disposable `mq_dxp` proof database. Requesting
// them anywhere else refuses to start; without the flag the module and table are absent. Not a production feature.
const supplierApplicationRequested = process.env.MERQLOOM_SUPPLIER_APPLICATION_PROOF === 'yes'
if (supplierApplicationRequested && !supplierApplicationProofEnabled()) {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Supplier application proof requires the disposable mq_dxp database')
}
// C5a v1: the supplier mapping review module (and its guarded migration) loads only on the disposable `mq_c5` proof database.
// Requesting it anywhere else refuses to start; without the flag the module and its tables are absent.
// C4-0 v1: the simulator payment provider and its ledger module load only on the disposable `mq_c4` proof database. Requesting them
// anywhere else refuses to start; without the flag neither exists and region payment providers are unchanged.
const c4Requested = c4ProofRequested()
if (c4Requested && !c4ProofDatabase()) {
  throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Payment proof requires the disposable mq_c4 database (or mq_c5b under the combined proof)')
}
const c5Requested = process.env.MERQLOOM_C5_MAPPING_PROOF === 'yes'
if (c5Requested) {
  const target = URL.parse(process.env.DATABASE_URL ?? '')
  if (!target || !['postgres:', 'postgresql:'].includes(target.protocol) || target.pathname !== '/mq_c5') {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Supplier mapping review proof requires the disposable mq_c5 database')
  }
}
// MG v1: merchant Google is off unless its switch and every backend setting are present (partial means off).
const merchantGoogle = merchantGoogleSettings(process.env)

module.exports = defineConfig({
  logger: safeLogger,
  modules: [
    { resolve:'./src/modules/supplier' },
    { resolve:'./src/modules/merchant-applicant' },
    ...(bindingProof ? [{ resolve:'./src/modules/buyer-ownership' }] : []),
    ...(ownerEditProof ? [{ resolve:'./src/modules/buyer-owner-edit' }] : []),
    ...(presentationProof ? [{ resolve:'./src/modules/merchant-presentation' }] : []),
    ...(publicationProof ? [{ resolve:'./src/modules/merchant-publication' }] : []),
    ...(quoteRequested ? [{ resolve:'./src/modules/merchant-quote' }] : []),
    ...(supplierApplicationRequested ? [{ resolve:'./src/modules/supplier-application' }] : []),
    ...(c5Requested ? [{ resolve:'./src/modules/supplier-review' }] : []),
    ...(c4Requested ? [
      { resolve:'./src/modules/payment-proof' },
      // Medusa's webhook route does not see a `webhook_delay` set here in 2.23 (proven on the stack): the delay stays 5000 ms.
      { resolve:'@medusajs/medusa/payment', options:{ providers:[{ resolve:'./src/modules/payment-proof/provider', id:'mq-sim' }] } },
    ] : []),
    { resolve:'@medusajs/medusa/auth', options: { providers: [
      { resolve:'@medusajs/medusa/auth-emailpass', id:'emailpass' },
      { resolve:'./src/providers/merchant-emailpass', id:'merchant-emailpass' },
      ...(merchantGoogle ? [{ resolve:'./src/providers/merchant-google', id:'merchant-google', options:merchantGoogle }] : []),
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
      authMethodsPerActor: { customer:['emailpass'], user:['emailpass'], merchant_applicant:['merchant-emailpass', ...(merchantGoogle ? ['merchant-google'] : [])] },
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
    }
  }
})
