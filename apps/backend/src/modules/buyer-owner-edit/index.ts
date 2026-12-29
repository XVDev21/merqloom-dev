import type { LoaderOptions } from '@medusajs/framework/types'
import { ContainerRegistrationKeys, MedusaError, Module } from '@medusajs/framework/utils'
import { editSchemaState } from '../buyer-ownership/owner-edit'
import BuyerOwnerEditService from './service'

// Registered only with both proofs and the edit switch (medusa-config.ts). Medusa runs module loaders at application start
// and never in its migration-only load, so db:migrate can install the schema while a started service refuses to run without
// the complete, enabled schema.
async function requireCompleteSchema({ container }: LoaderOptions) {
  const state = await editSchemaState(container.resolve(ContainerRegistrationKeys.PG_CONNECTION)).catch(() => 'incomplete')
  if (state !== 'complete') throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Owner edit proof requires its migrated schema')
}

export default Module('buyerOwnerEdit', { service: BuyerOwnerEditService, loaders: [requireCompleteSchema] })
