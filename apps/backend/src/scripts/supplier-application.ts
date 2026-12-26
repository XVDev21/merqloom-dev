import type { ExecArgs } from '@medusajs/framework/types'
import { MedusaError } from '@medusajs/framework/utils'

import { operatorList, operatorShow, operatorTransition, supplierApplicationEnabled, type Action } from '../modules/supplier-application/application'

// DX-P operator command. Deployment shell only: no web route, no new access right, proof setups only.
// MERQLOOM_SUPPLIER_ACTION: list | show | contacted | accept | decline. Exact ids and revisions; repeating is safe.
export default async function supplierApplication({ container }:ExecArgs) {
  if (!await supplierApplicationEnabled(container)) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Supplier applications are not enabled on this database.')
  }
  const { MERQLOOM_SUPPLIER_ACTION:action, MERQLOOM_SUPPLIER_ID:id, MERQLOOM_SUPPLIER_REVISION:rawRevision } = process.env
  const write = (value:unknown) => process.stdout.write(JSON.stringify(value) + '\n')
  if (action === 'list') { write(await operatorList(container)); return }
  if (!['show', 'contacted', 'accept', 'decline'].includes(action ?? '')) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Use list, show, contacted, accept or decline.')
  }
  if (!id || !/^sap_[0-9A-Z]{20,40}$/.test(id)) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Supply the exact application ID.')
  if (action === 'show') {
    const application = await operatorShow(container, id)
    if (!application) throw new MedusaError(MedusaError.Types.NOT_FOUND, 'No such application.')
    write(application)
    return
  }
  const revision = /^[1-9][0-9]{0,8}$/.test(rawRevision ?? '') ? Number(rawRevision) : NaN
  if (!Number.isSafeInteger(revision)) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Supply the exact current revision.')
  const result = await operatorTransition(container, id, revision, action as Action)
  if (result === 'not-found') throw new MedusaError(MedusaError.Types.NOT_FOUND, 'No such application.')
  if (result === 'stale') throw new MedusaError(MedusaError.Types.CONFLICT, 'The application changed. Show it again and use the current revision.')
  if (result === 'invalid') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'That step is not allowed from the current status.')
  write({ id, result })
}
