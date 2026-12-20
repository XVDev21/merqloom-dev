# C1-P4-T · Account-mode USD browser journey

Spec: `scripts/c1-account-usd-browser.js`. Release: C1-P4 v1. Base `83824192be6d2efb4162971647aa1595e9e645e2`, candidate `1d6b96d35d79035e288aa301640ad38850db2c7f` (C1-P4-S), 20 December 2026.

## Question

On a commercial PH/USD install in account mode, can a buyer take one direct product from the catalog to the signed-in cart summary, with the native USD amount, variant and quantity preserved, and no order or payment?

## Setup

One fresh stack per run, built from a `git archive` of the revision under test. Networks are internal and no port is published.

- PostgreSQL database `mq_c1_s1b_usd` with `merqloom.c1_receipt_disposable` set to `enabled`, and an isolated Redis.
- Backend: `MERQLOOM_BOOTSTRAP_PROFILE=commercial`, `db:migrate`, then `medusa exec ./src/scripts/c1-receipt-test.ts` with `MERQLOOM_C1_RECEIPT_DISPOSABLE=yes`, then `medusa start`. The only change to the archive is `admin: { disable: true }` in `medusa-config.ts`.
- Storefront: production `next build` and `next start` on `127.0.0.1:8000` with `MERQLOOM_CHECKOUT_MODE=account`, `MERQLOOM_TEST_DISPOSABLE=yes`, `MERQLOOM_BOOTSTRAP_PROFILE=commercial`.
- Sign-in: the synthetic issuer in `scripts/c1-buyer-ownership.test.mjs` at `buyer.example.test`. No buyer ownership or transfer flags are set.
- Browser: Chromium and `@playwright/cli` 0.1.24 in a container that shares the storefront's network namespace.

Then:

```sh
playwright-cli open http://127.0.0.1:8000/store
playwright-cli run-code --filename=scripts/c1-account-usd-browser.js
```

## What it checks

At 390 px and 1280 px with JavaScript, and at 390 px without it:

- The catalog shows USD 12.34 for the USD product and "Price unavailable" for the PHP-only product, which offers no Add.
- Add with quantity 2 gives a cart with variant Natural, quantity 2 and USD 24.68, offering the account step and no checkout.
- `/store/checkout` and a same-origin completion POST redirect to `/store/account`.
- After synthetic sign-in the account summary names the buyer and shows Natural, quantity 2, USD 24.68 for line and subtotal, and states that nothing was submitted.
- No peso amount and no horizontal overflow on any page it opens.

## Results

One run per revision.

| Revision | Result | Database after the run |
| --- | --- | --- |
| Base 8382419 | Failed in all three journeys: no USD price in the catalog; product page "temporarily unavailable" | 0 orders, payment collections, sessions, payments, reservations, carts |
| Candidate 1d6b96d | Passed all three journeys | 3 carts (one per journey); 0 orders, payment collections, sessions, payments, reservations |

## Limits

- The product, price, stock, location and shipping option come from the synthetic fixture. This does not show that a merchant can create a sellable product in Admin.
- One product with one variant. Variant switching, quantity update and remove are not exercised.
- The forged Add of the PHP-only variant, demo PHP, simulated checkout and other profiles are not covered here.
- Sign-in is synthetic. No real tenant, provider or account ownership is involved.
- Keyboard use, dark theme and the 320, 768 and 1440 px widths were not checked.
- Hosted CI does not run this spec.

## Rollback

Withhold or revert the pull request. It adds only this document and the spec.
