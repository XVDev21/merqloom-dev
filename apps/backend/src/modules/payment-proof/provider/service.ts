import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { AbstractPaymentProvider, MedusaError, PaymentActions, PaymentSessionStatus } from '@medusajs/framework/utils'
import type {
  AuthorizePaymentInput, AuthorizePaymentOutput, CancelPaymentInput, CancelPaymentOutput, CapturePaymentInput, CapturePaymentOutput,
  DeletePaymentInput, DeletePaymentOutput, GetPaymentStatusInput, GetPaymentStatusOutput, InitiatePaymentInput, InitiatePaymentOutput,
  ProviderWebhookPayload, RefundPaymentInput, RefundPaymentOutput, RetrievePaymentInput, RetrievePaymentOutput, UpdatePaymentInput,
  UpdatePaymentOutput, WebhookActionResult,
} from '@medusajs/framework/types'
import {
  claimEvent, databaseSeconds, effectShown, loadEvent, recordRefusal, sessionFacts, strongestForSession, touchEvent, type Query,
} from '../ledger'
import {
  currencyEquals, decideReplay, decimalEquals, digestOf, parseEventBody, parseSignatureHeader, timestampFresh, transitionRefused, verifySignature, type SimEvent,
} from '../rules'
import { markerPresent } from '../gate'
import { executorFrom } from './access'

// C4-0 simulator provider (docs/handoffs/C4-0-PAYMENT-STATES.md, A1 to A11). The provider is the gate on completion: it answers
// `authorizePayment` and `getPaymentStatus` from the ledger only, and decides webhook events by the checks of E3 and the replay rules
// of A3. A refusal returns not_supported and never throws; only a ledger write failure throws, to be retried.
const NOT_SUPPORTED: WebhookActionResult = {action:PaymentActions.NOT_SUPPORTED}

// A8: the key file holds 32 random bytes as 64 hex characters. With the proof on, a missing or short key fails startup closed.
function loadKey(path: string | undefined) {
  let text = ''
  try { text = path ? readFileSync(path, 'utf8').trim() : '' } catch { /* reported below, without the path or the content */ }
  if (!/^[0-9a-f]{64}$/.test(text)) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, 'The payment proof key file is missing, empty or not 32 bytes of hex')
  }
  return text
}

export class MqSimProvider extends AbstractPaymentProvider<Record<string, unknown>> {
  static identifier = 'mq-sim'
  private readonly resources: Record<string, unknown>
  private readonly key: string

  constructor(cradle: Record<string, unknown>, options: Record<string, unknown> = {}) {
    super(cradle, options)
    this.resources = cradle
    this.key = loadKey(process.env.MERQLOOM_C4_SIM_KEY_FILE)
  }

  // The database, through the payment module's own manager (A6). Nothing answers unless the marker is present.
  private async query(): Promise<Query | null> {
    const found = await executorFrom(this.resources)
    if (found.via === null) return null
    return (await markerPresent(found.query)) ? found.query : null
  }

  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentOutput> {
    return {id:`mqsim_${randomUUID()}`, status:PaymentSessionStatus.PENDING, data:{...input.data}}
  }
  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> { return {data:input.data, status:PaymentSessionStatus.PENDING} }
  async deletePayment(input: DeletePaymentInput): Promise<DeletePaymentOutput> { return {data:input.data} }

  // Medusa passes the session id as the idempotency key. Only an accepted event authorizes; a client completing the cart never does
  // (A2). Pending authorization is the deferred path of 2.23: the cart completes without a payment row and the state stays pending.
  private async statusOf(sessionId: string | undefined): Promise<PaymentSessionStatus> {
    const query = sessionId ? await this.query() : null
    if (!query || !sessionId) return PaymentSessionStatus.PENDING_AUTHORIZATION
    const strongest = await strongestForSession(query, sessionId)
    return strongest === 'captured' ? PaymentSessionStatus.CAPTURED : strongest === 'authorized' ? PaymentSessionStatus.AUTHORIZED : PaymentSessionStatus.PENDING_AUTHORIZATION
  }
  async authorizePayment(input: AuthorizePaymentInput): Promise<AuthorizePaymentOutput> {
    return {status:await this.statusOf(input.context?.idempotency_key), data:input.data}
  }
  async getPaymentStatus(input: GetPaymentStatusInput): Promise<GetPaymentStatusOutput> {
    return {status:await this.statusOf(input.context?.idempotency_key)}
  }

  // Recording no-ops (A2): Medusa calls these itself, and the native capture and refund rows are the record.
  async capturePayment(input: CapturePaymentInput): Promise<CapturePaymentOutput> { return {data:input.data} }
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> { return {data:input.data} }
  async retrievePayment(input: RetrievePaymentInput): Promise<RetrievePaymentOutput> { return {data:input.data} }
  async cancelPayment(input: CancelPaymentInput): Promise<CancelPaymentOutput> { return {data:input.data} }

  async getWebhookActionAndData(payload: ProviderWebhookPayload['payload']): Promise<WebhookActionResult> {
    const query = await this.query()
    if (!query) return NOT_SUPPORTED
    const raw = payload.rawData
    const rawBody = Buffer.isBuffer(raw) ? raw.toString('utf8') : typeof raw === 'string' ? raw : null
    const header = (payload.headers ?? {}) as Record<string, unknown>
    const value = Object.entries(header).find(([name]) => name.toLowerCase() === 'merqloom-sim-signature')?.[1]
    const signature = parseSignatureHeader(Array.isArray(value) ? value[0] : value)
    // Before the signature is proven nothing from the request is stored: only the code and the time (A3).
    if (rawBody === null || !signature || !verifySignature(this.key, signature.t, rawBody, signature.v1)) {
      await recordRefusal(query, 'BAD_SIGNATURE')
      return NOT_SUPPORTED
    }
    const parsed = parseEventBody(rawBody)
    if (!parsed.ok) {
      await recordRefusal(query, 'BAD_SIGNATURE')
      return NOT_SUPPORTED
    }
    if (!timestampFresh(signature.t, await databaseSeconds(query))) {
      await recordRefusal(query, 'STALE_SIGNATURE')
      return NOT_SUPPORTED
    }
    return this.decide(query, parsed.event, digestOf(rawBody))
  }

  // The checks after the signature: the sender signed this event, so its id is claimed whether the decision is accepted or refused.
  private async decide(query: Query, event: SimEvent, digest: string): Promise<WebhookActionResult> {
    const session = await sessionFacts(query, event.sessionId)
    let code: string | null = null
    if (!session) code = 'UNKNOWN_SESSION'
    else if (!decimalEquals(event.amount, session.amount)) code = 'AMOUNT_MISMATCH'
    else if (!currencyEquals(event.currency, session.currency)) code = 'CURRENCY_MISMATCH'
    else if (transitionRefused(event.type, {cancelled:session.cancelled})) code = 'INVALID_TRANSITION'
    const claimed = await claimEvent(query, event, digest, code ? 'refused' : 'accepted', code)
    if (!claimed) return this.replay(query, event, digest)
    return code || !session ? NOT_SUPPORTED : this.actionFor(event, session.amount, session.id)
  }

  private actionFor(event: SimEvent, sessionAmount: string, sessionId: string): WebhookActionResult {
    // The amount handed to Medusa is the session's own, never the body's (A4). Medusa drops `failed`, so it is recorded only.
    const action = event.type === 'payment.authorized' ? PaymentActions.AUTHORIZED : event.type === 'payment.captured' ? PaymentActions.SUCCESSFUL : PaymentActions.FAILED
    return {action, data:{session_id:sessionId, amount:sessionAmount}}
  }

  private async replay(query: Query, event: SimEvent, digest: string): Promise<WebhookActionResult> {
    const first = await loadEvent(query, event.id)
    if (!first) return NOT_SUPPORTED
    await touchEvent(query, event.id)
    const decision = decideReplay({
      digestMatches:first.digest === digest, firstDecision:first.decision,
      effectShown:first.decision === 'accepted' && first.type !== 'payment.failed' ? await effectShown(query, first.session_id, first.type) : true,
      secondsSinceLast:Number(first.seconds_since_last),
    })
    if (decision === 'conflict') await recordRefusal(query, 'IDEMPOTENCY_CONFLICT')
    if (decision !== 'repeat') return NOT_SUPPORTED
    const session = await sessionFacts(query, first.session_id)
    return session ? this.actionFor({...event, type:first.type as SimEvent['type']}, session.amount, session.id) : NOT_SUPPORTED
  }
}
