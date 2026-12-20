# C1-G-T · Combined browser rehearsal

Release: C1 combined gate v1 (Astra, 20 December 2026). Common base `bf852c3a7721cefc8ba57df38a558f4afccb3856` for application code and specs. Author Claude Sonnet 5.5. No application or CI file changes.

This is a disposable acceptance rehearsal. It is not a commercial sign-off.

## Method

Two fresh stacks, built from `git archive` of the base, on internal Docker networks with no published port: PostgreSQL on tmpfs, Redis, native Medusa, a production Next build, the synthetic issuer at `buyer.example.test`, and Chromium with `@playwright/cli` 0.1.24. The only change to the archive is `admin: { disable: true }` in `medusa-config.ts`. Secrets were random per stack. No existing spec was edited.

The two stacks use different profiles, because the journeys need them:

| | Proof stack | Commercial stack |
| --- | --- | --- |
| Database | `c1_buyer_binding_fresh` with its marker | `mq_c1_s1b_usd` with its marker |
| Catalog | PHP demo seed, stock raised to 500 | Commercial bootstrap and the `c1-receipt-test.ts` fixture |
| Storefront mode | `simulation`, disposable | `account`, disposable, `commercial` |
| Ownership flags | Binding on. Transfer on for ownership and restart, off for handover, receipt privacy and both expiry sets | None |
| Backend URL | Through the hold proxy | Direct |

Between ownership phases the fixtures in [C1-S2C.md](C1-S2C.md) were applied to the disposable Redis and database only. A new run name was used after each binding revocation, and the disposable Redis was flushed between independent sequences.

## Results, 20 December 2026

One pass of each. 50 of 50 steps passed, counting arm steps and the sign-in helper.

| Set | Steps | Specs |
| --- | --- | --- |
| Ownership: entry, populated cart, synthetic handoff, sign-out, isolation, revocation, expiry, receipts, pending orders | 17 | `c1-buyer-ownership-browser.js` |
| Owned cart still shown read-only after a restart | 2 | adopt phase, then a temporary check |
| Entry panel: signed out, signed in, Auth0 unset (three views and one sign-in helper) | 4 | `c1-entry-browser.js` |
| Handover to a second buyer, with and without a held lock | 4 | `c1-buyer-ownership-browser.js` |
| Receipt privacy | 6 | `c1-receipt-privacy-browser.js` |
| Expiry during a held completion: control, and held with each of four first pages | 10 | `c1-expiry-inflight-browser.js` |
| Quiet expiry: control and held | 4 | `c1-quiet-expiry-browser.js` |
| Commercial USD account journeys, cart and sign-in, then the same after a restart | 3 | `c1-account-usd-browser.js` and two temporary checks |

Database after the runs:

- Proof stack: 11 simulated order links over 11 distinct carts, so no cart was ordered twice.
- Commercial stack: 0 orders, payment collections, payments and reservations.

**Restart** means the backend and storefront processes were restarted and the Redis container was restarted with `docker restart` after `redis-cli save`. Redis wrote its snapshot to the image's anonymous `/data` volume, which a container restart keeps. The checks below need the earlier session, so they would fail on an empty Redis. PostgreSQL and the issuer kept running.

Stock on the proof stack was raised once, before the first journey, on its disposable database only. The statement writes no other table, so no reservation was touched:

```sql
update inventory_level set stocked_quantity=500, raw_stocked_quantity='{"value":"500","precision":20}';
```

The sign-in helper, the USD arm step and the two restart checks are not tracked specs. Their code is at the end of this record.

## Visual evidence

Widths differ by spec:

- Entry panel: 320, 390, 768, 1280 and 1440 px in light and dark, with keyboard order, focus, contrast, reduced motion and no JavaScript.
- Ownership views: the same five widths in light, dark at 390 and 1280 px only, with reduced motion emulated and keyboard focus on selected views.
- Commercial USD account: 390 and 1280 px in light, and 390 px without JavaScript. No dark theme or keyboard checks.

 All data is synthetic. They were kept in temporary session storage and are not committed, so they cannot be relied on later. Rerun to regenerate them.

## Limits

- The two profiles are not one install. No run has buyer ownership and commercial USD together.
- Orders, payment and shipping are simulated, and completion is delayed or dropped by a test proxy.
- Sign-in is synthetic. No real tenant, provider or populated cart on a real tenant.
- The merchant applicant, onboarding and Admin journeys have no browser coverage here.
- The simulated USD checkout and demo upgrade were not run in the browser. See C1-G-S and hosted CI.
- 200% reflow and the system theme setting were not exercised. Receipt privacy and expiry specs make no layout or keyboard checks claimed here.
- One run each, so this does not show the absence of intermittent failures.
- Hosted CI does not run these specs.

## Temporary check code

Run with `playwright-cli run-code` in the same browser session as the specs.

`signin.js`:

```js
async page => {
  const base = new URL(page.url()).origin
  await page.context().route(t => t.pathname === '/store/account/auth/login', async route => {
    const response = await route.fetch({ maxRedirects: 0 })
    const authorize = new URL(response.headers().location)
    if (authorize.origin !== 'https://buyer.example.test') throw new Error('not the synthetic issuer')
    const back = new URL(authorize.searchParams.get('redirect_uri'))
    back.searchParams.set('state', authorize.searchParams.get('state'))
    back.searchParams.set('code', btoa(JSON.stringify({ sub: 'gate|entry', email: 'gate-entry@example.test', nonce: authorize.searchParams.get('nonce') })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
    await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
  })
  await page.context().clearCookies()
  await page.goto(base + '/store/account/auth/login')
  await page.getByRole('link', { name: 'Sign out' }).waitFor()
  await page.context().unrouteAll({ behavior: 'wait' })
  return 'done'
}
```

`owned.js`:

```js
async page => {
  const base = new URL(page.url()).origin
  await page.goto(base + '/store/account')
  await page.getByText('Walnut · Qty 1').waitFor()
  if (await page.locator('main button, main input, main form').count()) throw new Error('owned cart has controls')
  await page.screenshot({ path: '.playwright-cli/gate-owned-after-restart.png', fullPage: true })
  return 'owned cart still shown, read-only'
}
```

`usd-arm.js`:

```js
async page => {
  const base = new URL(page.url()).origin
  await page.context().route(t => t.pathname === '/store/account/auth/login', async route => {
    const response = await route.fetch({ maxRedirects: 0 })
    const authorize = new URL(response.headers().location)
    if (authorize.origin !== 'https://buyer.example.test') throw new Error('not the synthetic issuer')
    const back = new URL(authorize.searchParams.get('redirect_uri'))
    back.searchParams.set('state', authorize.searchParams.get('state'))
    back.searchParams.set('code', btoa(JSON.stringify({ sub: 'gate|usd', email: 'gate-usd@example.test', nonce: authorize.searchParams.get('nonce') })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'))
    await route.fulfill({ response, status: 302, headers: { ...response.headers(), location: back.href } })
  })
  await page.context().clearCookies()
  await page.goto(base + '/store/receipt-fixture-usd')
  await page.getByLabel('Quantity').fill('2')
  await page.getByRole('button', { name: 'Add Natural to cart' }).click()
  await page.waitForURL(t => t.pathname === '/store/cart')
  await page.goto(base + '/store/account/auth/login')
  await page.getByText('Natural · Qty 2').waitFor()
  await page.context().unrouteAll({ behavior: 'wait' })
  return 'done'
}
```

`usd-check.js`:

```js
async page => {
  const base = new URL(page.url()).origin
  await page.goto(base + '/store/account')
  await page.getByText('Natural · Qty 2').waitFor()
  const text = await page.locator('main').innerText()
  if ((text.match(/USD\s*24\.68/g) ?? []).length < 2) throw new Error('amount lost: ' + text)
  await page.screenshot({ path: '.playwright-cli/gate-usd-after-restart.png', fullPage: true })
  await page.goto(base + '/store/cart')
  if (await page.getByRole('spinbutton', { name: 'Quantity' }).inputValue() !== '2') throw new Error('quantity lost')
  return 'account summary and cart kept USD 24.68, quantity 2'
}
```

## Rollback

Withhold or revert the pull request. It adds only this record.
