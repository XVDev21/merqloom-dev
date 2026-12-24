import type { SubscriberArgs, SubscriberConfig } from '@medusajs/framework'
import { ContainerRegistrationKeys, defineFileConfig } from '@medusajs/framework/utils'
import { combinedEnvironment } from '../modules/proof-profile'
import { dispatchSupplierProofOrder } from '../modules/supplier/proof-dispatch'
import { orderIdForPayment } from '../modules/supplier/proof-payment-gate'

// C5b-0 D4: a native capture is the second trigger for supplier dispatch (order.placed is the first, reconcile the backstop). Loaded only in
// the combined environment; the dispatch worker itself still resolves the profile and refuses everything unless it is `combined`.
defineFileConfig({ isDisabled: () => !combinedEnvironment() })

export default async function supplierProofPaymentDispatch({ container, event }: SubscriberArgs<{ id: string }>) {
  const connection = container.resolve<{ raw: (sql: string, bindings: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }>(ContainerRegistrationKeys.PG_CONNECTION)
  const orderId = await orderIdForPayment(async (sql, params = []) => (await connection.raw(sql, params)).rows, event.data.id)
  // A payment with no single order (an event before completion, or an unlinked payment) is not an error: nothing to dispatch yet.
  if (orderId) await dispatchSupplierProofOrder(container, orderId)
}

export const config: SubscriberConfig = { event: 'payment.captured' }
