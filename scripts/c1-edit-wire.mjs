// C1-EDIT-1 · the login stand-in for the owner-edit browser journeys. scripts/c1-edit-browser.js marks where it is
// injected (/* @wire */). Injected as source, so it must stay self-contained: it reads the run id from globalThis.QA.run.
//
// Each browser context answers the synthetic issuer with its own identity: a context whose identity is set signs in as
// that identity; a context with no identity is refused with error=access_denied, which the storefront treats as a
// cancelled sign-in. Same scheme as scripts/c1-buyer-ownership-browser.js (sub = run|identity, synthetic email).
export async function wire(context) {
  const run = globalThis.QA.run
  await context.route(url => url.pathname === '/store/account/auth/login', async route => {
    const response = await route.fetch({ maxRedirects: 0 })
    const authorize = new URL(response.headers().location)
    if (authorize.origin !== 'https://buyer.example.test') throw new Error('login must go to the synthetic issuer')
    const back = new URL(authorize.searchParams.get('redirect_uri'))
    back.searchParams.set('state', authorize.searchParams.get('state'))
    const identity = context.identity
    if (identity) {
      const claims = { sub: run + '|' + identity, email: `${run}-${identity}@example.test`, nonce: authorize.searchParams.get('nonce') }
      back.searchParams.set('code', btoa(JSON.stringify(claims)).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
    } else {
      back.searchParams.set('error', 'access_denied')
    }
    await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
  })
  // Sign out: the synthetic issuer's end-session URL is answered with the post-logout redirect it names, the same as the
  // ownership harness, so the browser lands back on the storefront without a real provider.
  await context.route(url => url.pathname === '/store/account/auth/logout', async route => {
    const response = await route.fetch({ maxRedirects: 0 })
    const issuer = new URL(response.headers().location)
    const back = issuer.searchParams.get('post_logout_redirect_uri') ?? issuer.searchParams.get('returnTo')
    if (!back) throw new Error('the logout redirect names no return address')
    await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back } })
  })
}

// Replaces the /* @wire */ marker in the browser body with this function's source.
export function injectWire(body) {
  const marker = '/* @wire */'
  if (body.split(marker).length !== 2) throw new Error('the browser body must contain exactly one /* @wire */ marker')
  return body.replace(marker, wire.toString())
}
