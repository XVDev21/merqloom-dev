import type { ExecArgs } from '@medusajs/framework/types'
import { MedusaError } from '@medusajs/framework/utils'

import { operatorList, operatorReasons, operatorShow, operatorTransition, quoteDatabaseVerified, quoteProofEnabled } from '../modules/merchant-quote/quote'

// C3 v1 operator command (docs/handoffs/C3-PLATFORM.md). Deployment shell only: no web route, no new access right.
// Prints no tokens, keys or digests. Exact IDs and revisions; repeating the exact transition is safe.
export default async function merchantQuote({ container }:ExecArgs) {
  if (!quoteProofEnabled() || !await quoteDatabaseVerified(container)) {
    throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'Quote requests are not enabled on this database.')
  }
  const { MERQLOOM_QUOTE_ACTION:action, MERQLOOM_QUOTE_ID:id, MERQLOOM_QUOTE_REVISION:rawRevision, MERQLOOM_QUOTE_REASON:reason } = process.env
  const write = (value:unknown) => process.stdout.write(JSON.stringify(value) + '\n')
  if (action === 'list') { write(await operatorList(container)); return }
  if (!id || !/^mqr_[0-9A-Z]{20,40}$/.test(id)) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Supply the exact request ID.')
  if (action === 'show') {
    const request = await operatorShow(container, id)
    if (!request) throw new MedusaError(MedusaError.Types.NOT_FOUND, 'No such request.')
    write(request)
    return
  }
  const revision = /^[1-9][0-9]{0,9}$/.test(rawRevision ?? '') ? Number(rawRevision) : NaN
  if (!Number.isSafeInteger(revision)) throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Supply the exact current revision.')
  let transition:Parameters<typeof operatorTransition>[3]
  if (action === 'contacted') transition = { action:'contacted' }
  else if (action === 'close' && (operatorReasons as readonly string[]).includes(reason ?? '')) {
    transition = { action:'close', reason:reason as typeof operatorReasons[number] }
  } else throw new MedusaError(MedusaError.Types.INVALID_DATA, 'Use list, show, contacted, or close with quoted, declined or no-response.')
  const result = await operatorTransition(container, id, revision, transition)
  if (result === 'not-found') throw new MedusaError(MedusaError.Types.NOT_FOUND, 'No such request.')
  if (result === 'stale') throw new MedusaError(MedusaError.Types.CONFLICT, 'The request changed. List it again and use the current revision.')
  if (result === 'invalid') throw new MedusaError(MedusaError.Types.NOT_ALLOWED, 'That transition is not allowed from the current status.')
  write({ id, result })
}
