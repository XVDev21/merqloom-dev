// Shared validation for the shopper's own details. Pure: no server-only imports, so the form, the action and the tests read one rule set.
export type Work = 'company' | 'self-employed' | 'none'
export type ProfileAddress = { line1: string; line2: string; city: string; province: string; postal: string }
export type ShopperProfile = { firstName: string; lastName: string; phone: string; work: Work; company: string; address: ProfileAddress | null }
export type FieldName = 'firstName' | 'lastName' | 'phone' | 'work' | 'company' | 'line1' | 'line2' | 'city' | 'province' | 'postal'
export type ProfileErrors = { errors: Partial<Record<FieldName, string>> }

const control = /[\u0000-\u001f\u007f]/
const mobile = /^(?:09(\d{9})|\+639(\d{9}))$/

export function parseProfile(form: FormData): ShopperProfile | ProfileErrors {
  const read = (name: FieldName) => String(form.get(name) ?? '').trim()
  const errors: Partial<Record<FieldName, string>> = {}
  const name = (field: 'firstName' | 'lastName') => {
    const value = read(field)
    if (value.length > 80) errors[field] = 'Keep this under 80 characters.'
    else if (control.test(value)) errors[field] = 'Remove the unusual characters.'
    return value
  }
  const firstName = name('firstName')
  const lastName = name('lastName')

  const raw = read('phone').replace(/[\s\-()]/g, '')
  let phone = ''
  if (raw) {
    const match = mobile.exec(raw)
    if (match) phone = '+639' + (match[1] ?? match[2])
    else errors.phone = 'Enter a Philippine mobile number, such as 09171234567.'
  }

  const work = read('work') as Work
  const workValid = work === 'company' || work === 'self-employed' || work === 'none'
  if (!workValid) errors.work = 'Choose one option.'
  const company = read('company')
  if (company.length > 120) errors.company = 'Keep this under 120 characters.'
  else if (control.test(company)) errors.company = 'Remove the unusual characters.'
  else if (work === 'company' && !company) errors.company = 'Enter your company name.'

  const address = {
    line1: read('line1'), line2: read('line2'), city: read('city'), province: read('province'), postal: read('postal'),
  }
  const anyAddress = Object.values(address).some(Boolean)
  let shownAddress: ProfileAddress | null = null
  if (anyAddress) {
    for (const field of ['line1', 'line2', 'city', 'province'] as const) {
      if (address[field].length > 120) errors[field] = 'Keep this under 120 characters.'
      else if (control.test(address[field])) errors[field] = 'Remove the unusual characters.'
    }
    if (!address.line1) errors.line1 = 'Enter your street address.'
    if (!address.city) errors.city = 'Enter your city or municipality.'
    if (!address.province) errors.province = 'Enter your province.'
    if (!/^\d{4}$/.test(address.postal)) errors.postal = 'Enter a 4-digit postal code.'
    shownAddress = address
  }

  if (Object.keys(errors).length) return { errors }
  return {
    firstName, lastName, phone, work: workValid ? work : 'none',
    company: work === 'company' ? company : '',
    address: shownAddress,
  }
}
