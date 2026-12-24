import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { supplierGrant, type SupplierGrant } from '../../api/admin/supplier/access'
import { ExceptionInputError } from '../supplier/exceptions'
import { parseId, ReviewError, type ErrorCode } from './rules'

// Shared route handling (docs/handoffs/C5-MAPPING.md, A7). Order: authentication (middleware), grant (403), then each handler checks
// request shape (400), scope (404), revision (409) and state (409). Only fixed codes leave; nothing from a failure is echoed.
export async function handle(req: AuthenticatedMedusaRequest, res: MedusaResponse, permission: 'read' | 'map',
  work: (grant: SupplierGrant, actor: string) => Promise<unknown>, failure: ErrorCode = 'SUPPLIER_UNAVAILABLE') {
  const grant = await supplierGrant(req, res, permission)
  if (!grant) return
  try {
    res.status(200).json(await work(grant, req.auth_context.actor_id))
  } catch (error) {
    if (error instanceof ReviewError) {
      res.status(error.status).json({error:{code:error.code}, ...(error.mapping && {mapping:error.mapping})})
      return
    }
    const code: ErrorCode = failure === 'EXCEPTIONS_UNAVAILABLE' || error instanceof ExceptionInputError ? 'EXCEPTIONS_UNAVAILABLE' : 'SUPPLIER_UNAVAILABLE'
    res.status(code === 'EXCEPTIONS_UNAVAILABLE' ? 500 : 503).json({error:{code}})
  }
}

export const canMap = (grant: SupplierGrant) => grant.permissions.includes('map')
export function idParam(req: AuthenticatedMedusaRequest): string {
  const id = parseId(req.params.id)
  if (!id) throw new ReviewError('SUPPLIER_MAPPING_NOT_FOUND')
  return id
}
// A malformed body is refused after scope-free checks only; it never reaches the database.
export function shape<T>(parsed: {ok: true; value: T} | {ok: false; code: 'INVALID_REQUEST' | 'UNSUPPORTED_CURRENCY'}): T {
  if (!parsed.ok) throw new ReviewError(parsed.code)
  return parsed.value
}
