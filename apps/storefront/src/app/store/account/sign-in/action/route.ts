import { NextRequest } from 'next/server'
import { readCappedForm } from '../../../body-limit'
import { buyerReturn, signInBuyer, signInPath } from '../../../buyer-session'
import { privateResponse, redirectForm, sameOrigin } from '../../../form-security'
import { supplierProofKey } from '../../../supplier-config'
import { otherActorHome } from '../../../../active-session'
import { shopperActive } from '../../auth0'
import { activeSupplierBuyer } from '../active-supplier'

export async function POST(request: NextRequest) {
  if (!supplierProofKey()) return privateResponse(404)
  if (!sameOrigin(request)) return privateResponse(403)
  if (await activeSupplierBuyer()) return redirectForm(request, '/store/cart')
  const elsewhere = await otherActorHome('supplier', shopperActive)
  if (elsewhere) return redirectForm(request, elsewhere)
  let next = '/store'
  try {
    const form = await readCappedForm(request)
    if (!form) return privateResponse(413, 'Payload Too Large')
    next = buyerReturn(form.get('next'))
    const email = form.get('email'), password = form.get('password')
    if (typeof email === 'string' && email.trim().length > 0 && email.length <= 120 &&
      typeof password === 'string' && password.length > 0 && password.length <= 1024 &&
      await signInBuyer(email.trim(), password)) return redirectForm(request, next)
    return redirectForm(request, `${signInPath(next)}&error=credentials`)
  } catch {
    return redirectForm(request, `${signInPath(next)}&error=service`)
  }
}
