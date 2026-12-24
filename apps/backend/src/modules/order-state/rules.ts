// C6 order state (docs/handoffs/C6-JOURNEYS.md, D1). One pure derivation for the buyer and the merchant. It reads native facts
// only (see read.ts) and imports nothing, so the storefront, the Admin routes and the tests all see the same answer.
export const ORDER_STATE_KEYS = [
  'refunded', 'partly_refunded', 'cancelled', 'payment_failed', 'awaiting_payment', 'delivered', 'partly_delivered', 'shipped',
  'partly_shipped', 'late', 'supplier_problem', 'paid_sending', 'retrying', 'preparing', 'confirmed',
] as const
export type OrderStateKey = typeof ORDER_STATE_KEYS[number]

export const maxRequestAttempts = 3

export type RequestFacts = { status: 'pending' | 'accepted' | 'failed'; attempts: number; errorCode: string | null }
export type OrderFacts = {
  orderStatus: string
  provider: 'system' | 'mq-sim'
  supplierLine: boolean
  authorized: boolean
  captured: number
  refunded: number
  amount: number
  paymentFailed: boolean
  fulfillmentStatus: string
  request: RequestFacts | null
  // Null unless the C6 guard is on: the late or sending threshold added to its start (D4). Never a default.
  expectedBy: Date | null
  now: Date
}

// D1 payment failed: every payment cancelled with nothing captured, or the C4-0 failed fact (an accepted failed event and no accepted
// authorization or capture). The native payment may stay live after a failed event, so a live payment does not hide it. A capture or a
// cancelled order always wins.
export function paymentFailedFact(input: {
  paymentCount: number; livePaymentCount: number; captured: number; orderStatus: string; proofState: string | null
}) {
  if (input.captured > 0 || input.orderStatus === 'canceled') return false
  if (input.proofState === 'failed') return true
  return input.paymentCount > 0 && input.livePaymentCount === 0
}

export type OrderState = { key: OrderStateKey; refundPending: boolean; expectedBy: Date | null }

const state = (key: OrderStateKey, extra: Partial<OrderState> = {}): OrderState => ({ key, refundPending: false, expectedBy: null, ...extra })

// First match wins. The request row decides "preparing": a native fulfilment exists from allocation, before the supplier answers.
export function deriveOrderState(facts: OrderFacts): OrderState {
  const { captured, refunded, request } = facts
  if (captured > 0 && refunded >= captured) return state('refunded')
  if (refunded > 0 && captured > refunded) return state('partly_refunded')
  if (facts.orderStatus === 'canceled') return state('cancelled', { refundPending: captured > refunded })
  if (facts.paymentFailed) return state('payment_failed')
  const paid = facts.provider === 'mq-sim' ? captured >= facts.amount : facts.authorized || captured >= facts.amount
  if (!paid && request?.status !== 'accepted') return state('awaiting_payment')
  switch (facts.fulfillmentStatus) {
    case 'delivered': return state('delivered')
    case 'partially_delivered': return state('partly_delivered')
    case 'shipped': return state('shipped')
    case 'partially_shipped': return state('partly_shipped')
  }
  const due = facts.expectedBy !== null && facts.expectedBy.getTime() <= facts.now.getTime()
  if (due && (request?.status === 'accepted' || (!facts.supplierLine && !request))) return state('late', { expectedBy: facts.expectedBy })
  if (request?.status === 'failed' || (request?.status === 'pending' && request.attempts >= maxRequestAttempts)) return state('supplier_problem')
  if (facts.supplierLine && !request) return state(due ? 'supplier_problem' : 'paid_sending')
  if (request?.status === 'pending') return state('retrying')
  if (request?.status === 'accepted') return state('preparing')
  return state('confirmed')
}

export type WordingContext = { refunded?: string; total?: string; refundPending?: boolean; expectedBy?: string; reason?: string | null }
export type Wording = { label: string; next: string }

// Dates, never durations. An unknown date says so.
export function orderWording(key: OrderStateKey, view: 'buyer' | 'merchant', context: WordingContext = {}): Wording {
  const buyer = view === 'buyer'
  const pick = (b: Wording, m: Wording) => (buyer ? b : m)
  const same = (label: string, next = ''): Wording => ({ label, next })
  switch (key) {
    case 'refunded': return same('Refunded')
    case 'partly_refunded': return pick(
      { label: `Partly refunded: ${context.refunded ?? 'an amount'} of ${context.total ?? 'the total'} returned`, next: 'Contact the store' },
      { label: 'Partly refunded', next: 'Review the order' })
    case 'cancelled': return {
      label: context.refundPending ? 'Cancelled (refund pending)' : 'Cancelled',
      next: context.refundPending ? (buyer ? 'Nothing to do yet' : 'Check the refund') : '',
    }
    case 'payment_failed': return pick(
      { label: "Payment didn't go through", next: 'Contact the store' }, { label: 'Payment failed', next: 'Contact the buyer' })
    case 'awaiting_payment': return pick(
      { label: 'Waiting for payment', next: 'Nothing to do yet' }, { label: 'Waiting for capture', next: 'Capture the payment' })
    case 'delivered': return same('Delivered')
    case 'partly_delivered': return same('Partly delivered')
    case 'shipped': return pick({ label: 'On its way', next: '' }, { label: 'Shipped', next: 'Mark delivered when received' })
    case 'partly_shipped': return pick({ label: 'Partly on its way', next: '' }, { label: 'Partly shipped', next: 'Mark delivered when received' })
    case 'late': return pick(
      { label: context.expectedBy ? `Taking longer than expected; expected by ${context.expectedBy} (simulated)` : 'Taking longer than expected; no date is known',
        next: 'Contact the store' },
      { label: `Late: no shipment by ${context.expectedBy ?? 'the expected date'}`, next: 'Contact the supplier' })
    case 'supplier_problem': return pick(
      { label: "We're checking your order", next: 'Nothing to do yet' }, { label: `Problem: ${context.reason ?? 'submission failed; contact your operator'}`, next: '' })
    case 'paid_sending': return pick(
      { label: 'Preparing with supplier', next: '' }, { label: 'Paid; not yet sent', next: '' })
    case 'retrying': return pick({ label: 'Preparing with supplier', next: '' }, { label: 'Retrying', next: '' })
    case 'preparing': return pick({ label: 'Preparing with supplier', next: '' }, { label: 'With supplier', next: 'Mark shipped when sent' })
    case 'confirmed': return pick({ label: 'Order confirmed', next: '' }, { label: 'Ready to fulfil', next: 'Fulfil in Admin' })
  }
}

const reasons: Record<string, string> = {
  PAYMENT_NOT_VERIFIED: 'payment not captured; capture it, then retry',
  TRANSIENT_TRANSPORT: 'supplier not answering',
  UNKNOWN_SKU: 'supplier item not recognised; check the mapping',
}
// A whitelisted sentence for the merchant, never the raw code. Null when there is no code.
export function merchantReason(code: string | null | undefined, options: { attemptsExhausted?: boolean } = {}) {
  if (options.attemptsExhausted) return reasons.TRANSIENT_TRANSPORT
  if (!code) return null
  return Object.prototype.hasOwnProperty.call(reasons, code) ? reasons[code] : 'submission failed; contact your operator'
}

// After an admin refund order.total reads 0, so the cart total is the amount to show (as proofOrderTotal does).
export function originalTotal(input: { orderTotal: number; cartTotal: number | null; refunded: number }) {
  return input.refunded > 0 && input.orderTotal <= 0 ? input.cartTotal : input.orderTotal
}
