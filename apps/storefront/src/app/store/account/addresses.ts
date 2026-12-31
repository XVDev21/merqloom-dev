import 'server-only'

// B1-U2: the shopper's address book, over the signed /internal/buyer/addresses route. Identity is the signed subject alone.
import { callBuyer } from './ownership'
import type { AddressDraft } from './address-fields'

export type Address = AddressDraft & { id: string; default: boolean }
export type AddressQuery = { purpose: 'addresses' } | { purpose: 'address-add'; makeDefault: boolean; address: AddressDraft }
  | { purpose: 'address-edit'; id: string; address: AddressDraft } | { purpose: 'address-delete' | 'address-default'; id: string }

const texts = ['id', 'line1', 'line2', 'city', 'province', 'postal', 'phone'] as const
const isAddress = (item: unknown): item is Address => Boolean(item) && typeof (item as Address).default === 'boolean' &&
  texts.every(name => typeof (item as Address)[name] === 'string')

// 'refused' is the route's one 404: switched off, or a change it does not allow. Anything unclear is 'unavailable', never an empty book.
export async function addressBook(buyer: { sub: string; sid: string }, query: AddressQuery):
  Promise<{ addresses: Address[] } | 'refused' | 'unavailable'> {
  try {
    // Null when the binding is off or the sign-in was ended.
    const response = await callBuyer(buyer, 'addresses', query)
    if (response?.status === 404) return 'refused'
    if (!response?.ok) return 'unavailable'
    const body = await response.json() as { addresses?: unknown }
    return Array.isArray(body.addresses) && body.addresses.every(isAddress) ? { addresses: body.addresses } : 'unavailable'
  } catch {
    return 'unavailable'
  }
}
