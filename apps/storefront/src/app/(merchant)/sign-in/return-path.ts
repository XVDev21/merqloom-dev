// The protected merchant pages a sign-in may return to. A fixed list on this site, so no other address can be slipped in.
const page = /^\/onboarding(?:\?edit=1|\/(?:presentation|preview|quote|publish(?:\/versions(?:\/[1-9]\d{0,9})?)?))?$/

export function merchantReturn(value: unknown) {
  return typeof value === 'string' && page.test(value) ? value : undefined
}

// The workspace itself is where sign-in lands anyway, so it needs no parameter.
export function signInFor(path: string) {
  return path === '/onboarding' ? '/sign-in' : '/sign-in?' + new URLSearchParams({ return:path })
}
