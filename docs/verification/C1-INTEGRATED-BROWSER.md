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

**Restart** means the backend and storefront processes were restarted and the Redis container was restarted after a save. PostgreSQL and the issuer kept running.

The two temporary restart checks and the sign-in helper are not tracked. They assert: on the owned cart, `Walnut · Qty 1` with no control; on the USD account, `Natural · Qty 2`, USD 24.68 twice, and quantity 2 in the cart.

## Visual evidence

The specs wrote screenshots at their own widths, including 320 to 1440 px in light and dark for the entry panel and ownership views. All data is synthetic. They were kept in temporary session storage and are not committed, so they cannot be relied on later. Rerun to regenerate them.

## Limits

- The two profiles are not one install. No run has buyer ownership and commercial USD together.
- Orders, payment and shipping are simulated, and completion is delayed or dropped by a test proxy.
- Sign-in is synthetic. No real tenant, provider or populated cart on a real tenant.
- The merchant applicant, onboarding and Admin journeys have no browser coverage here.
- The simulated USD checkout and demo upgrade were not run in the browser. See C1-G-S and hosted CI.
- One run each, so this does not show the absence of intermittent failures.
- Hosted CI does not run these specs.

## Rollback

Withhold or revert the pull request. It adds only this record.
