// B1-U2: one typed address, checked with the profile's own rules. Pure: the form handler and the tests read one rule set.
import { parseProfile } from './profile-fields'

export type AddressDraft = { line1: string; line2: string; city: string; province: string; postal: string; phone: string }
export const addressFields = ['line1', 'line2', 'city', 'province', 'postal', 'phone'] as const
export type AddressField = typeof addressFields[number]
const required: AddressField[] = ['line1', 'city', 'province', 'postal']

export function parseAddress(form: FormData): { address: AddressDraft } | { fields: AddressField[] } {
  const only = new FormData()
  for (const name of addressFields) only.set(name, String(form.get(name) ?? ''))
  only.set('work', 'none')
  const parsed = parseProfile(only)
  // An address left wholly empty is no address to the profile; here every required box is then named.
  if ('errors' in parsed) {
    const named = addressFields.filter(name => name in parsed.errors || (required.includes(name) && !String(form.get(name) ?? '').trim()))
    return { fields: named }
  }
  return parsed.address ? { address: { ...parsed.address, phone: parsed.phone } } : { fields: required }
}
