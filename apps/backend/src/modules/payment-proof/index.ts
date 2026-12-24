import { MedusaService, Module, model } from '@medusajs/framework/utils'

// C4-0 ledger (A3). Proof-only: the module loads, and its marker-guarded migration runs, only on the disposable `mq_c4` database.
// `payment_proof_event` is claimed by an event id only after the parse, signature and timestamp checks pass; `payment_proof_refusal`
// holds refusals that happen before the signature is proven and carries nothing from the request.
export const PAYMENT_PROOF_MODULE = 'paymentProof'

export const PaymentProofEvent = model.define('payment_proof_event', {
  id: model.id({ prefix:'ppevt' }).primaryKey(),
  session_id: model.text(),
  type: model.text(),
  digest: model.text(),
  decision: model.text(),
  code: model.text().nullable(),
  amount: model.text(),
  currency: model.text(),
  deliveries: model.number(),
  first_received_at: model.dateTime(),
  last_received_at: model.dateTime(),
})

export const PaymentProofRefusal = model.define('payment_proof_refusal', {
  id: model.id({ prefix:'pprf' }).primaryKey(),
  code: model.text(),
  received_at: model.dateTime(),
})

export class PaymentProofService extends MedusaService({ PaymentProofEvent, PaymentProofRefusal }) {}
export default Module(PAYMENT_PROOF_MODULE, { service:PaymentProofService })
