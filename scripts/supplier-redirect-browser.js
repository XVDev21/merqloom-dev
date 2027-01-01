// SUPPLIER (Q, Milestone A close): browser proof for the supplier-proof buyer's redirects. One function expression.
// Opt-in: runs only as phase 'supplier'. The existing session and toast phases do not reference this file.
// Inputs from globalThis.DXL: { phase: 'supplier', side: 'before' | 'after', before, store, out,
//   supplierBuyer: { email, password }   // synthetic, from the disposable C6 fixture file only (never logged)
//   supplierPdp: '/store/<handle>'       // a product page whose variant is supplier-channel
// Contract (dx-light-runner.mjs phaseResult): exactly one "### Result" block with { phase, side, findings, seen }.
// Disposable only: the storefront must be served with MERQLOOM_SUPPLIER_BUYER_PROOF=true, a non-default pk key and the
// 127.0.0.1:19001 backend. Without those, supplierProofKey() is undefined and the supplier entry is a 404 (session phase covers that).
async page => {
  const { phase, side, before, store, out, supplierBuyer, supplierPdp } = globalThis.DXL
  let current // the page the last journey opened, for the screenshot at the point of failure
  const browser = page.context().browser()
  const findings = [], seen = {}
  const check = (value, message) => { if (!value) { if (before) findings.push(message); else throw new Error(message) } }
  const run = async (name, journey) => {
    try { await journey() } catch (error) {
      if (before) findings.push(`${name}: ${error.message}`)
      else {
        // The screenshot shows the page at the point of failure; a failed screenshot never hides the journey's own error.
        if (current && out) await current.screenshot({ path: `${out}/supplier-failure-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40)}.png`, fullPage: true }).catch(() => {})
        throw error
      }
    }
  }
  const at = surface => { try { return new URL(surface.url()).pathname } catch { return null } }
  const open = async ({ width = 1280 } = {}) => {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    context.issuerHits = 0
    // The hosted issuer is never reached: each request to it is counted and aborted, so a sign-in that goes there is reported, not a cert error.
    await context.route('https://buyer.example.test/**', route => { context.issuerHits += 1; return route.abort() })
    const surface = await context.newPage()
    current = surface
    surface.setDefaultTimeout(30000)
    return { context, surface }
  }
  const settle = async (surface, url) => {
    const response = await surface.goto(url, { waitUntil: 'load' })
    await surface.waitForLoadState('networkidle').catch(() => {})
    return response ? response.status() : null
  }

  // Guards first, so a missing input fails the phase clearly rather than testing nothing.
  check(phase === 'supplier', `supplier spec run as phase ${phase}`)
  check(store && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(store), 'the supplier phase is not on a local disposable store')
  check(supplierBuyer && typeof supplierBuyer.email === 'string' && typeof supplierBuyer.password === 'string', 'no synthetic supplier buyer is provided')
  check(typeof supplierPdp === 'string' && /^\/store\/[a-z0-9-]+$/.test(supplierPdp), 'no supplier product page is provided')

  // S1: the supplier entry is reachable for a guest once supplier proof is on (no 404), and shows the sign-in form.
  await run('supplier guest entry shows the supplier sign-in', async () => {
    const { context, surface } = await open()
    const status = await settle(surface, store + '/store/account/sign-in')
    check(status === 200, `the supplier sign-in answered ${status}, expected 200 with supplier proof on`)
    check(await surface.getByRole('button', { name: 'Sign in', exact: true }).count() === 1, 'the supplier sign-in has no Sign in button')
    seen.supplierEntry = `status ${status} with supplier proof on`
    await context.close()
  })

  // S2: the synthetic buyer signs in through the real form. With no supplier cart yet, the entry still shows the form.
  await run('supplier buyer signs in, and the entry stays on the form until a supplier cart exists', async () => {
    const { context, surface } = await open()
    await settle(surface, store + '/store/account/sign-in')
    await surface.getByLabel('Email', { exact: true }).fill(supplierBuyer.email)
    await surface.getByLabel('Password', { exact: true }).fill(supplierBuyer.password)
    await Promise.all([
      surface.waitForLoadState('load'),
      surface.getByRole('button', { name: 'Sign in', exact: true }).click(),
    ])
    const cookies = await context.cookies()
    check(cookies.some(cookie => cookie.name === 'merqloom_buyer' && cookie.path === '/store' && cookie.httpOnly), 'no merqloom_buyer cookie (path /store, httpOnly) after the supplier sign-in')
    await settle(surface, store + '/store/account/sign-in')
    check(at(surface) === '/store/account/sign-in', `a signed-in buyer with no supplier cart was moved to ${at(surface)} before a cart exists`)
    seen.supplierSignIn = 'merqloom_buyer cookie set (path /store, httpOnly); entry stays on the form before a supplier cart'
    await context.close()
  })

  // S3: a supplier-channel add creates the supplier cart; the supplier entry then goes to /store/cart.
  await run('supplier cart add moves the supplier entry to /store/cart', async () => {
    const { context, surface } = await open()
    await settle(surface, store + '/store/account/sign-in')
    await surface.getByLabel('Email', { exact: true }).fill(supplierBuyer.email)
    await surface.getByLabel('Password', { exact: true }).fill(supplierBuyer.password)
    await Promise.all([surface.waitForLoadState('load'), surface.getByRole('button', { name: 'Sign in', exact: true }).click()])
    await settle(surface, store + supplierPdp)
    await surface.getByRole('button', { name: /^Add .*to cart/i }).first().click()
    await surface.locator('[data-cart-announcer][role=status]').getByText(/added|cart/i).first().waitFor({ state: 'attached', timeout: 15000 })
    await settle(surface, store + '/store/account/sign-in')
    check(at(surface) === '/store/cart', `the supplier entry after a supplier add went to ${at(surface)}, expected /store/cart`)
    seen.supplierCart = 'supplier entry lands on /store/cart after a supplier-channel add'
    await context.close()
  })

  // S4: a shopper login start from the supplier session goes to the supplier home and never reaches the hosted sign-in.
  await run('shopper login from a supplier session goes to /store/cart without the hosted sign-in', async () => {
    const { context, surface } = await open()
    await settle(surface, store + '/store/account/sign-in')
    await surface.getByLabel('Email', { exact: true }).fill(supplierBuyer.email)
    await surface.getByLabel('Password', { exact: true }).fill(supplierBuyer.password)
    await Promise.all([surface.waitForLoadState('load'), surface.getByRole('button', { name: 'Sign in', exact: true }).click()])
    await settle(surface, store + supplierPdp)
    await surface.getByRole('button', { name: /^Add .*to cart/i }).first().click()
    // The same wait as S3: the supplier cart exists only once the add has answered, before the login is tried.
    await surface.locator('[data-cart-announcer][role=status]').getByText(/added|cart/i).first().waitFor({ state: 'attached', timeout: 15000 })
    await settle(surface, store + '/store/account/sign-in')
    check(at(surface) === '/store/cart', `precondition: the supplier entry after a supplier add went to ${at(surface)}, expected /store/cart`)
    const hitsBefore = context.issuerHits
    // An aborted hosted request is a reported result, not a crash: the hit count and the page location decide.
    await surface.goto(store + '/store/account/auth/login', { waitUntil: 'load' }).catch(() => {})
    await surface.waitForLoadState('networkidle').catch(() => {})
    check(context.issuerHits === hitsBefore, 'a shopper login from a supplier session reached the hosted sign-in')
    check(at(surface) === '/store/cart', `a shopper login from a supplier session went to ${at(surface)}, expected /store/cart`)
    await context.close()
  })

  seen.notExercised = ['supplier sign-out: not in this phase (gap, not run)', 'shopper and supplier both signed in: not reachable through the entries (gap, not run)']
  return { phase, side, findings, seen }
}
