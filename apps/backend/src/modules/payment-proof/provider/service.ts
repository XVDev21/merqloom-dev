import { randomUUID } from 'node:crypto'
import { AbstractPaymentProvider, MedusaError, PaymentActions, PaymentSessionStatus } from '@medusajs/framework/utils'
import type {
  AuthorizePaymentInput, AuthorizePaymentOutput, CancelPaymentInput, CancelPaymentOutput, CapturePaymentInput, CapturePaymentOutput,
  DeletePaymentInput, DeletePaymentOutput, GetPaymentStatusInput, GetPaymentStatusOutput, InitiatePaymentInput, InitiatePaymentOutput,
  ProviderWebhookPayload, RefundPaymentInput, RefundPaymentOutput, RetrievePaymentInput, RetrievePaymentOutput, UpdatePaymentInput,
  UpdatePaymentOutput, WebhookActionResult,
} from '@medusajs/framework/types'
import { executorFrom, probeAccess } from './access'

// C4-0 simulator provider (docs/handoffs/C4-0-PAYMENT-STATES.md). THIS IS THE A6 SKELETON: it proves what the provider can read
// and does nothing else yet. Authorization answers pending and every webhook is not_supported, so it can never authorize anything.
export class MqSimProvider extends AbstractPaymentProvider<Record<string, unknown>> {
  static identifier = 'mq-sim'
  private readonly resources: Record<string, unknown>

  constructor(cradle: Record<string, unknown>, options: Record<string, unknown> = {}) {
    super(cradle, options)
    this.resources = cradle
  }
  private cradle() { return this.resources }

  async initiatePayment(input: InitiatePaymentInput): Promise<InitiatePaymentOutput> {
    return {id:`mqsim_${randomUUID()}`, status:PaymentSessionStatus.PENDING, data:{...input.data, a6:await probeAccess(this.cradle())}}
  }
  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> { return {data:input.data, status:PaymentSessionStatus.PENDING} }
  async deletePayment(input: DeletePaymentInput): Promise<DeletePaymentOutput> { return {data:input.data} }
  // Medusa passes the session id as the idempotency key, so the probe can also read this very session.
  async authorizePayment(input: AuthorizePaymentInput): Promise<AuthorizePaymentOutput> {
    return {status:PaymentSessionStatus.PENDING, data:{...input.data, a6Authorize:await probeAccess(this.cradle(), input.context?.idempotency_key)}}
  }
  async capturePayment(input: CapturePaymentInput): Promise<CapturePaymentOutput> { return {data:input.data} }
  async refundPayment(input: RefundPaymentInput): Promise<RefundPaymentOutput> { return {data:input.data} }
  async retrievePayment(input: RetrievePaymentInput): Promise<RetrievePaymentOutput> { return {data:input.data} }
  async cancelPayment(input: CancelPaymentInput): Promise<CancelPaymentOutput> { return {data:input.data} }
  async getPaymentStatus(_input: GetPaymentStatusInput): Promise<GetPaymentStatusOutput> { return {status:PaymentSessionStatus.PENDING} }
  // A6 skeleton only: probes the reads from the webhook path and records one row, so the runner can see that the write works, how
  // long the route waited (A11) and how often a throwing provider is retried (A1). BAD_SIGNATURE here means "every read worked",
  // STALE_SIGNATURE means "a read failed"; the real refusal codes replace this when the provider is implemented.
  async getWebhookActionAndData(payload: ProviderWebhookPayload['payload']): Promise<WebhookActionResult> {
    const found = await executorFrom(this.cradle())
    if (found.via === null) return {action:PaymentActions.NOT_SUPPORTED}
    const raw = payload.rawData
    const text = Buffer.isBuffer(raw) ? raw.toString('utf8') : typeof raw === 'string' ? raw : ''
    let sessionId: string | undefined
    try { const parsed = JSON.parse(text) as {sessionId?: unknown}; if (typeof parsed.sessionId === 'string') sessionId = parsed.sessionId } catch { /* not JSON */ }
    const result = await probeAccess(this.cradle(), sessionId)
    const ok = Object.values(result.reads).every(read => (read as {ok: boolean}).ok)
    await found.query('insert into payment_proof_refusal (id, code, received_at, created_at, updated_at) values (?, ?, now(), now(), now())',
      [`pprf_${randomUUID()}`, ok ? 'BAD_SIGNATURE' : 'STALE_SIGNATURE'])
    if (text.includes('PROBE_THROW')) throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, 'A6 probe: a throwing provider')
    return {action:PaymentActions.NOT_SUPPORTED}
  }
}
