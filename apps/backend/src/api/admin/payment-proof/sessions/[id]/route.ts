import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { readProof } from '../../read'

export const AUTHENTICATE = false

export async function GET(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  await readProof(req, res, 'session')
}
