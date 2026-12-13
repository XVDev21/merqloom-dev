import type { AuthenticatedMedusaRequest, MedusaResponse } from '@medusajs/framework/http'
import { z } from '@medusajs/framework/zod'
import { readActivation, saveActivation } from '../../../../modules/merchant-applicant/activation'
import { verifiedApplicant } from '../identity'

const name = z.string().min(2).max(80).regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u)
const shopDraft = z.object({
  name:z.string().trim().transform(value => value.normalize()).pipe(name),
  revision:z.number().int().min(0).max(2147483646),
}).strict()

export async function GET(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = await verifiedApplicant(req)
  if (!applicant) { res.status(401).json({code:'APPLICANT_UNAUTHORIZED'}); return }
  res.json({email:applicant.email,...await readActivation(req.scope,applicant.id)})
}

export async function POST(req:AuthenticatedMedusaRequest, res:MedusaResponse) {
  const applicant = await verifiedApplicant(req)
  if (!applicant) { res.status(401).json({code:'APPLICANT_UNAUTHORIZED'}); return }
  const draft = shopDraft.safeParse(req.body)
  if (!draft.success) { res.status(400).json({code:'INVALID_SHOP_NAME'}); return }
  const { name, revision } = draft.data
  const result = await saveActivation(req.scope,applicant.id,name,revision)
  if (result.status === 'unavailable') { res.status(403).json({code:'ASSIGNMENT_UNAVAILABLE'}); return }
  if (result.status === 'conflict') {
    res.status(409).json({code:'STALE_DRAFT',current:{email:applicant.email,...result.current}})
    return
  }
  res.json({email:applicant.email,...result})
}
