import type { MedusaContainer } from '@medusajs/framework'
import { createCustomerAddressesWorkflow, deleteCustomerAddressesWorkflow, updateCustomerAddressesWorkflow, updateCustomersWorkflow } from '@medusajs/medusa/core-flows'
import { boundCustomer as bindCustomer } from '../orders/binding'

// The route's only outside calls, in one place: the binding check (unchanged) and the native Medusa writes. Tests replace these; the route never imports them directly.
export const deps = {
  boundCustomer: (container: MedusaContainer, identity: Parameters<typeof bindCustomer>[1]) => bindCustomer(container, identity),
  writes: {
    updateCustomers: (scope: MedusaContainer, input: { selector: { id: string[] }; update: Record<string, unknown> }) =>
      updateCustomersWorkflow(scope).run({ input: input as never }),
    deleteAddresses: (scope: MedusaContainer, ids: string[]) => deleteCustomerAddressesWorkflow(scope).run({ input: { ids } }),
    updateAddress: (scope: MedusaContainer, id: string, update: Record<string, unknown>) =>
      updateCustomerAddressesWorkflow(scope).run({ input: { selector: { id: [id] }, update: update as never } }),
    createAddress: (scope: MedusaContainer, address: Record<string, unknown>) =>
      createCustomerAddressesWorkflow(scope).run({ input: { addresses: [address as never] } }),
  },
}
