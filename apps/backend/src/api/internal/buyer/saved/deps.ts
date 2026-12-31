import type { MedusaContainer } from '@medusajs/framework'
import { ContainerRegistrationKeys } from '@medusajs/framework/utils'
import { updateCustomersWorkflow } from '@medusajs/medusa/core-flows'
import { boundCustomer as bindCustomer } from '../orders/binding'

// The route's only outside calls: the shared binding check and the native customer read and write. Tests replace these.
export const deps = {
  boundCustomer: (container: MedusaContainer, identity: Parameters<typeof bindCustomer>[1]) => bindCustomer(container, identity),
  readMetadata: async (scope: MedusaContainer, customer: string): Promise<Record<string, unknown> | null> => {
    const query = scope.resolve(ContainerRegistrationKeys.QUERY)
    const { data } = await query.graph({ entity: 'customer', fields: ['id', 'metadata'], filters: { id: customer } })
    const row = data[0] as { metadata?: Record<string, unknown> | null } | undefined
    return row ? row.metadata ?? {} : null
  },
  writeMetadata: (scope: MedusaContainer, customer: string, metadata: Record<string, unknown>) =>
    updateCustomersWorkflow(scope).run({ input: { selector: { id: [customer] }, update: { metadata } } as never }),
}
