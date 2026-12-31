// SESSION + TOAST (Q): structure of the session and toast browser spec. Offline: read as text and parsed, never run against a stack.
//   node --test scripts/session-toast-browser.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'session-toast-browser.js')
const source = readFileSync(file, 'utf8')
const body = source.split('\n').filter(line => !line.trimStart().startsWith('//')).join('\n').trim()

test('the spec is one async page expression that parses', () => {
  assert.ok(body.startsWith('async page =>'), 'one async page function')
  assert.doesNotThrow(() => new vm.Script('(' + body + ')'), 'parses as one expression')
})

test('phases come from the runner context, and each phase is answered with the matching result', () => {
  assert.ok(body.includes('globalThis.DXL'), 'reads globalThis.DXL')
  assert.ok(body.includes("phase === 'session'") && body.includes("phase === 'toast'"), 'two phases: session and toast')
  assert.ok(body.includes('return { phase, side, findings, seen }'), 'returns the result contract shape')
})

test('session: guest and signed-in direct entries, merchant create, shopper login, Google, supplier entry', () => {
  for (const entry of ["'/sign-in?mode=create'", "'/store/account/auth/login?mode=signup'", "'/store/account/auth/login?provider=google'", "'/store/account/auth/login'", "'/store/account/sign-in'"]) {
    assert.ok(body.includes(entry), 'entry ' + entry)
  }
  assert.ok(body.includes("'/store/account'") && body.includes('safe current actor home'), 'a signed-in shopper lands on the safe home')
  assert.ok(body.includes('issuerHits'), 'hosted sign-in hits are counted, not guessed')
})

test('session: reset and recovery still reach the issuer while signed in', () => {
  assert.ok(body.includes("mode=reset"), 'reset is checked')
  assert.ok(body.includes('issuerHits') && body.includes('reset did not reach the issuer'), 'reset reaches the issuer while signed in')
})

test('session: no loop on an inaccessible protected page (bounded navigations)', () => {
  assert.ok(body.includes('framenavigated') && body.includes('loop'), 'navigations are counted')
})

test('session: S correction (signed-in shopper): merchant Google start is an entry too; the menu and footer drop every merchant entry', () => {
  assert.ok(body.includes("'/merchant-auth/google'"), 'the merchant Google entry is checked')
  assert.ok(body.includes("'Become a merchant'"), 'the account menu drops Become a merchant')
  assert.ok(body.includes("'Start your shop'") && body.includes("locator('footer')"), 'the footer drops Start your shop')
})

test('session: navbar and footer offer no sign-in or create-account while signed in', () => {
  assert.ok(body.includes("locator('footer')") && body.includes("'Create account'") && body.includes("'Merchant sign-in'"), 'footer and header are read for entries')
})

test('session: logout returns the guest entries, and login reaches the issuer again', () => {
  assert.ok(body.includes("'Sign out'") && body.includes('/store/account/auth/logout'), 'sign-out goes through logout')
  assert.ok(body.includes('guest again') && body.includes("'Sign in'"), 'guest state after sign-out offers Sign in')
})

test('toast: catalog and PDP add shows the data-cart-toast group with View cart, and the cart shows the quantity (U contract)', () => {
  assert.ok(body.includes("'[data-cart-toast]'") && body.includes("'added'"), 'the visible toast is the data-cart-toast added state')
  assert.ok(body.includes("'View cart'"), 'View cart link (the arrow is aria-hidden since U 186930a)')
  assert.ok(body.includes("/^Add .*to cart/i"), 'PDP and catalog button names via the Add ... to cart pattern')
  assert.ok(body.includes("'/store/cart'"), 'View cart leads to the cart')
  assert.ok(body.includes('quantity') && body.includes('confirmed'), 'the quantity is confirmed in the cart')
  assert.ok(body.includes("'/store'"), 'the catalog is an entry point')
})

test('toast: a double click adds once, and the no-JS add still posts natively', () => {
  assert.ok(body.includes('clickCount: 2'), 'a double click is tried')
  assert.ok(body.includes('javaScriptEnabled: false') && body.includes('/store/cart'), 'no-JS add lands on the cart')
})

test('toast: dismiss hides it, focus stays on a real control, and reduced motion removes the animation', () => {
  assert.ok(body.includes('Dismiss'), 'dismiss is checked')
  assert.ok(body.includes('activeElement'), 'focus is checked on a real control')
  assert.ok(body.includes("reducedMotion: 'reduce'") && body.includes('animationDuration'), 'reduced motion is checked')
})

test('toast: unavailable and malformed answers show honest uncertainty with View cart and no resubmit', () => {
  assert.ok(body.includes("'refused'") && body.includes("'Review cart'") && body.includes('error=unavailable'), 'the unavailable state is the refused toast with Review cart')
  assert.ok(body.includes('resubmit'), 'no resubmit is asserted')
})

test('synthetic data only, no real identities, no live provider, no cookie or password is typed', () => {
  assert.ok(body.includes('@example.test') && body.includes('buyer.example.test'), 'synthetic emails and issuer')
  assert.equal(/\.fill\(['"][^'"]*password/i.test(body), false, 'no password field is filled')
})

test('runner contract: returns { phase, side, findings, seen } and records failures on the before side', () => {
  assert.ok(body.includes('return { phase, side, findings, seen }'), 'the result is the phaseResult shape')
  assert.ok(body.includes('if (!before) throw error'), 'the candidate throws, the baseline records')
})

test('path-only diagnostics: no failure message carries the full URL', () => {
  assert.equal(body.includes('${surface.url()}'), false, 'no full-URL interpolation in a message')
  assert.ok(body.includes('const at = surface => new URL(surface.url()).pathname'), 'paths come from one helper')
})

test('no /store/products/ paths: the PDP is /store/<handle>', () => {
  assert.equal(body.includes('/store/products/'), false, 'no /store/products/ path')
  assert.ok(body.includes("'/store/' + handle"), 'the PDP path is /store/<handle>')
})

test('S 56cf9ca: supplier entry is a 404 for a guest, the other-shopper callback keeps the current shopper, and the gaps are recorded', () => {
  assert.ok(body.includes('guestStatus: 404'), 'the guest supplier entry is a 404')
  assert.ok(body.includes('signed in ${entry.path} answered'), 'the signed-in supplier entry is also checked against its 404')
  assert.ok(body.includes("'auth0|session-q'") && body.includes('a callback for another shopper moved'), 'another shopper callback keeps the current one')
  assert.ok(body.includes('notExercised'), 'the merchant and supplier-buyer redirects are recorded as not exercised')
})

test('S 6edc3fd: landing and help actions for a signed-in shopper and a guest, footer Merchants column, apply skipped or checked', () => {
  assert.ok(body.includes("'/start/supplier'") && body.includes("'/help'"), 'the five landing pages are checked')
  assert.ok(body.includes("'Go to your account'") && body.includes("'/store/account'"), 'the primary action is Go to your account to /store/account')
  assert.ok(body.includes("startsWith('/sign-in')"), 'no link to a sign-in route for a signed-in shopper')
  assert.ok(body.includes("'Merchants'") && body.includes('footer'), 'the footer has no Merchants column')
  assert.ok(body.includes("'Go to merchant setup'") && body.includes("'Browse the store'"), 'Help: merchant setup gone for shopper, Browse the store kept')
  assert.ok(body.includes('supplierApply') && body.includes('skipped'), 'the apply page is skipped and said so when disabled')
  assert.ok(body.includes("/^(Start your shop|Request a quote)$/"), 'guest start action matches Start your shop or Request a quote')
  assert.ok(body.includes("startsWith('/sign-in?mode=create')"), 'guest start goes to /sign-in?mode=create')
})

test('STACK: timers run on page.clock; one add closes at 4 s, hover pauses, unhover resumes', () => {
  assert.ok(body.includes('surface.clock.install()'), 'the clock is installed for the toast journeys')
  assert.ok(body.includes('clock.runFor(3999)') && body.includes('clock.runFor(2)') && body.includes('const release ='), 'the 4 s close is checked 1 ms either side, holds released')
  assert.equal(/runFor\((2500|6000|30000)\)/.test(body), false, 'no loose margins remain')
  assert.ok(body.includes('clock.pauseAt(') && !body.includes('await surface.clock.install()\n'), 'every fake clock is paused after install, so real time on adds does not count')
  assert.ok(body.includes('.hover()') && body.includes('mouse.move(0, 0)'), 'hover pauses and leaving resumes')
})

test('STACK: region, kinds, toggle and Escape use the design selectors', () => {
  assert.ok(body.includes("'[data-cart-toasts]'") && body.includes('data-expanded'), 'the region and data-expanded')
  assert.ok(body.includes("'[data-cart-toast]'"), 'each toast is [data-cart-toast]')
  assert.ok(body.includes('Show all notifications') && body.includes("'Show fewer'"), 'the toggle labels')
  assert.ok(body.includes("'Escape'"), 'Escape collapses')
})

test('STACK: three quick adds stack newest first, older toasts gain time, expansion is descending', () => {
  assert.ok(body.includes('newestFirst'), 'the expected order is newest first')
  assert.ok(['just after 4 s the newest has closed', 'just after 14 s only the oldest (+10 s twice) is up', 'just after 24 s none is up'].every(text => body.includes(text)), 'the 4, 14 and 24 s deadlines of three stacked toasts are checked by title')
  assert.ok(body.includes('Show all notifications (3)'), 'the collapsed toggle counts three')
})

test('STACK: a problem toast closes after 4 s like an added one, Dismiss works before that, and problem toasts stack with +10 s', () => {
  assert.ok(body.includes('the problem toast closed before 4 s'), 'the problem toast is still up at 3.9 s')
  assert.ok(body.includes('still showing after 4 s'), 'the problem toast is gone by 4.1 s')
  assert.ok(body.includes("name: 'Dismiss', exact: true") && body.includes('clock.runFor(1000)'), 'Dismiss works before the timer')
  assert.ok(body.includes('the older problem toast did not gain 10 s') && body.includes('just after 4 s only the older problem toast should be up'), 'problem toasts stack with +10 s, checked by title at 4 s and by count at 14 s')
  assert.equal(body.includes('clock.runFor(60000)'), false, 'the old 60 s rule is gone')
})

test('STACK: placement at 1280, 768 and 390; shots for single, collapsed and expanded at each width and theme', () => {
  assert.ok(body.includes('header') && body.includes('box.y >= header.y + header.height - 1'), 'at 768 and wider the region is under the header')
  assert.ok(body.includes('covers Cart') && body.includes('covers Account'), 'the region covers neither Cart nor Account')
  assert.ok(body.includes('viewport.height - 40'), 'under 768 the region is at the bottom')
  assert.ok(body.includes('stack-single-') && body.includes('stack-collapsed-') && body.includes('stack-expanded-'), 'the three stack shots')
  assert.ok(body.includes('[390, 768, 1280]') && body.includes("['light', 'dark']"), 'every width and theme')
})

test('STACK: signed-in shots of /, /start and /help/shopping with the footer in view at 1280 and 390', () => {
  assert.ok(body.includes("['/', 'home']") && body.includes("['/start', 'start']") && body.includes("['/help/shopping', 'help-shopping']"), 'the three pages')
  assert.ok(body.includes("footer').scrollIntoViewIfNeeded()") && body.includes('[1280, 390]'), 'the footer is in view at both widths')
})

// Runs the real spec with a stub page whose browser refuses to open a context. Every journey then fails inside run(), so anything
// that escapes is a scope or syntax error in the spec itself (the live run 4 ReferenceError: stackPhase is not defined).
for (const phase of ['session', 'toast']) {
  test(`scope: the ${phase} phase runs to its first browser call with no ReferenceError`, async () => {
    const compiled = new vm.Script('(' + body + ')')
    const run = compiled.runInThisContext()
    const stubBrowser = { newContext: async () => { throw new Error('STUB_BROWSER') } }
    const stubPage = { context: () => ({ browser: () => stubBrowser }) }
    const saved = globalThis.DXL
    globalThis.DXL = { phase, side: 'before', before: true, store: 'http://127.0.0.1:8000', out: '/tmp/none', pdpHandle: 'desk-tray' }
    try {
      const result = await run(stubPage)
      assert.equal(result.phase, phase)
      assert.ok(Array.isArray(result.findings) && result.findings.length > 0, 'the baseline records the stub failures as findings')
      assert.ok(result.findings.every(item => !/ReferenceError|TypeError/.test(item)), 'no scope or type error inside a journey: ' + result.findings.join(' | ').slice(0, 300))
    } catch (error) {
      assert.ok(!/ReferenceError|SyntaxError|TypeError/.test(String(error)), 'the spec threw a scope or syntax error before the first browser call: ' + error)
      throw error
    } finally {
      globalThis.DXL = saved
    }
  })
}

test('A1R: focus pause on the frozen clock, the emulated hidden-tab pause, and both are labelled as emulated', () => {
  assert.ok(body.includes("focus()") && body.includes("'View cart', exact: true"), 'keyboard focus is put on the toast View cart link, named View cart')
  assert.equal(body.includes('View cart →'), false, 'no toast link name carries the aria-hidden arrow')
  assert.ok(body.includes('clock.runFor(10000)') && body.includes('the toast closed before the full 4 s after focus left'), 'focus holds past 4 s and resumes with the full 4 s')
  assert.ok(body.includes("visibilitychange") && body.includes('emulated visibilitychange'), 'hidden-tab timing is emulated and labelled')
  assert.ok(body.includes('not a real keyboard'), 'the focus check is labelled emulated')
})

test('A1R: Tab goes from Add into the stack, through Dismiss, and on; the pressed Add is not covered; the phone list is capped at 70 per cent', () => {
  assert.ok(body.includes("closest('[data-cart-toasts]')") && body.includes("/Dismiss/"), 'Tab enters the stack and reaches Dismiss')
  assert.ok(body.includes("/View cart/") && body.includes('steps.some'), 'Tab reaches View cart in the sequence')
  assert.ok(body.includes('viewport.height * 0.7 + 1'), 'the phone open list is at most 70 per cent')
  assert.ok(body.includes('the stack covers the pressed Add'), 'the pressed Add is not covered at 390 and 1280')
})

test('A1R: touch is emulated only and labelled as such; the real-device limit is recorded', () => {
  assert.ok(body.includes('touch emulation, not a real device'), 'the touch check is labelled as emulation')
  assert.ok(body.includes('real device'), 'the real-device limit is recorded in the spec')
})

test('A1R merchant fixture: a synthetic applicant through the real create form, with synthetic-only data and no preview touch', () => {
  assert.ok(body.includes("'/sign-in?mode=create'") && body.includes("'Create merchant account'"), 'the applicant is created through the real create form')
  assert.ok(body.includes('merchant-a1r-') && body.includes('@example.test'), 'the applicant address is synthetic under example.test')
  assert.equal(/password\s*=\s*'[^']+'/.test(body), false, 'no literal password is written in the spec')
  assert.equal(body.includes('console.log'), false, 'the spec does not log')
})

test('A1R merchant entries: the shopper login routes land on /onboarding and reach no hosted sign-in', () => {
  assert.ok(body.includes("check(at(surface) === '/onboarding'"), 'a merchant shopper entry lands on /onboarding')
  assert.ok(body.includes("'/store/account/auth/login?mode=signup&return=/store/cart'"), 'the signup entry uses the real login route, not the nonexistent /store/account/sign-up')
  assert.equal(body.includes('/store/account/sign-up'), false, 'no reference to a nonexistent /store/account/sign-up route')
  assert.ok(body.includes('merchant ${path} reached the hosted sign-in'), 'a merchant entry checks the issuer is not reached')
})

test('A1R merchant entries: the supplier entry is a 404 for a merchant while proof is off; the apply page is observed, not asserted to land on /onboarding', () => {
  assert.ok(body.includes("check(supplierEntry.status === 404"), 'the supplier entry is asserted as 404 for a merchant')
  assert.ok(body.includes('seen.supplierApplyObserved'), 'the supplier apply page is recorded as observed only')
  assert.equal(body.includes("settle(surface, store + '/start/supplier/apply')\n      check"), false, 'no landing assertion on the supplier apply page')
})

test('A1R merchant chrome and logout: no shopper Sign in or Create account on public pages; Shopper account absent; sign-out then shopper entry reaches the issuer', () => {
  assert.ok(body.includes("['Sign in', 'Create account', 'Shopper account']"), 'public header and footer are checked for the three shopper names')
  assert.ok(body.includes("name: 'Sign out', exact: true }).first()"), 'merchant sign-out uses the real control')
  assert.ok(body.includes('after merchant sign-out the shopper entry did not reach the hosted sign-in'), 'the shopper entry reaches the issuer after merchant sign-out')
})

test('A1R gaps are recorded, not claimed: supplier and both-signed-in are listed as not run', () => {
  assert.ok(body.includes('supplier-proof buyer to /store/cart: supplier proof off (gap, not run)'), 'the supplier gap is recorded')
  assert.ok(body.includes('both signed in: not reachable'), 'the both-signed-in gap is recorded')
  assert.equal(body.includes('no merchant session in the disposable runtime'), false, 'the old merchant gap note is removed')
})

test('Milestone A touch: a hasTouch and isMobile context at 390, tap Add, tap to expand, tap Dismiss, labelled as emulation', () => {
  assert.ok(body.includes('hasTouch: true, isMobile: true') && body.includes("viewport: { width: 390"), 'touch emulation context at 390')
  assert.ok(body.includes('touch emulation, not a real device'), 'the touch check is labelled as emulation')
  assert.ok(body.includes('.tap()') && body.includes('toggle(surface).tap()'), 'the steps use tap')
  assert.ok(body.includes('a tap on Dismiss did not remove one toast'), 'Dismiss by tap removes one toast')
})

test('Milestone A scroll: six toasts at 390 expanded; the list stays within 70dvh, scrolls inside, and the last Dismiss is reachable', () => {
  assert.ok(body.includes('index < 6'), 'six toasts are added')
  assert.ok(body.includes('viewport.height * 0.7 + 1') && body.includes('scrollHeight > element.clientHeight'), 'the cap and an inner scroll are checked')
  assert.ok(body.includes('the last toast Dismiss was not reachable inside the list'), 'the last Dismiss is reachable and used')
  assert.ok(body.includes('frozen') || body.includes('freeze(surface)'), 'the frozen clock is used')
})

test('Milestone A scroll fix: each add waits for the toast count to rise, and six are asserted before expanding', () => {
  assert.ok(body.includes("waitForFunction(count => document.querySelectorAll('[data-cart-toast]').length >= count, index + 1"), 'the next click waits for the count to rise')
  assert.ok(body.includes('expected six toasts before expanding'), 'the count of six is asserted before expanding')
  assert.ok(body.indexOf('expected six toasts before expanding') < body.indexOf("check(await region(surface).getAttribute('data-expanded') === 'true', 'the stack did not expand with six toasts')"), 'the six check comes before the expand check')
})
