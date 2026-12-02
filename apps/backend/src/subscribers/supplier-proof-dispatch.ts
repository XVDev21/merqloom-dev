import type { SubscriberArgs, SubscriberConfig } from '@medusajs/framework'
import { defineFileConfig } from '@medusajs/framework/utils'
import { dispatchSupplierProofOrder } from '../modules/supplier/proof-dispatch'
import { supplierDispatchProofEnabled } from '../modules/supplier/routing-proof-target'

defineFileConfig({ isDisabled: () => !supplierDispatchProofEnabled() })

export default async function supplierProofDispatch({ container, event }: SubscriberArgs<{ id: string }>) {
  await dispatchSupplierProofOrder(container, event.data.id)
}

export const config: SubscriberConfig = { event: 'order.placed' }
