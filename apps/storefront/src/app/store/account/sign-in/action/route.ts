import { NextRequest, NextResponse } from 'next/server'
import { buyerReturn, signInBuyer, signInPath } from '../../../buyer-session'
import { redirectForm, sameOrigin } from '../../../form-security'
import { supplierProofKey } from '../../../supplier-config'

export async function POST(request: NextRequest) {
  if (!supplierProofKey()) return new NextResponse(null, {status:404})
  if (!sameOrigin(request)) return new NextResponse(null, {status:403})
  let next = '/store'
  try {
    const form = await request.formData()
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
