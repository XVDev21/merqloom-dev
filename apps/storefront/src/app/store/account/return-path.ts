// The shopper pages a sign-in may return to. A fixed list on this site, so no other address can be slipped in.
const page = /^(?:\/|\/store(?:\/(?:[a-z0-9-]{1,128}|account\/orders(?:\/order_[A-Za-z0-9]{1,100})?))?)(?:\?[A-Za-z0-9_=&%+.*-]{0,256})?$/

export function shopperReturn(value: unknown) {
  return typeof value === 'string' && page.test(value) ? value : undefined
}
