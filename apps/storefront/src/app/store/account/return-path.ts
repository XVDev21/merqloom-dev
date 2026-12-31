// The shopper pages a sign-in may return to. A fixed list on this site, so no other address can be slipped in.
const page = /^(?:\/|\/store(?:\/(?:[a-z0-9-]{1,128}|cart\/review|account\/(?:addresses|notifications|security|orders(?:\/order_[A-Za-z0-9]{1,100})?)))?)(?:\?[A-Za-z0-9_=&%+.*-]{0,256})?$/

export function shopperReturn(value: unknown) {
  return typeof value === 'string' && page.test(value) ? value : undefined
}

// SETTINGS: account mode ends at the signed-in cart. A guest signs in and comes back to the read-only review of the cart.
export const reviewPath = '/store/cart/review'
export const reviewSignInPath = '/store/account/auth/login?' + new URLSearchParams({ returnTo: reviewPath })
