import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { createCustomerAddressesWorkflow, deleteCustomerAddressesWorkflow, updateCustomerAddressesWorkflow } from '@medusajs/medusa/core-flows'
import { boundCustomer as bindCustomer } from '../orders/binding'

// The route's only outside calls, in one place: the binding check (unchanged) and the native Medusa customer address workflows.
export type AddressRow = { id: string; created_at?: string | Date | null; address_1?: string | null; address_2?: string | null; city?: string | null; province?: string | null
  postal_code?: string | null; phone?: string | null; metadata?: Record<string, unknown> | null; deleted_at?: unknown }

export const deps = {
  boundCustomer: (container: MedusaContainer, identity: Parameters<typeof bindCustomer>[1]) => bindCustomer(container, identity),
  async listRows(container: MedusaContainer, customer: string): Promise<AddressRow[]> {
    const query = container.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({ entity: 'customer', fields: ['id', 'addresses.*'], filters: { id: customer } })
    const row = data[0] as unknown as { addresses?: AddressRow[] } | undefined
    return (row?.addresses ?? []).filter(item => !item.deleted_at)
  },
  createAddress: (container: MedusaContainer, address: Record<string, unknown>) =>
    createCustomerAddressesWorkflow(container).run({ input: { addresses: [address as never] } }),
  updateAddress: (container: MedusaContainer, id: string, update: Record<string, unknown>) =>
    updateCustomerAddressesWorkflow(container).run({ input: { selector: { id: [id] }, update: update as never } }),
  deleteAddresses: (container: MedusaContainer, ids: string[]) => deleteCustomerAddressesWorkflow(container).run({ input: { ids } }),
}
