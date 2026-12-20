# C1-P4-S · Native PH USD in direct commercial account mode

Base `83824192be6d2efb4162971647aa1595e9e645e2`. Author Claude Opus 5.5. Release C1-P4 v1 from Astra (20 December 2026).

## Defect (C1-RECORD journey check V1)

Before this change, `checkoutCurrency` in `apps/storefront/src/app/store/cart-native.ts` returned USD only for disposable simulation on the commercial profile. In the account mode, where the public flow stops at the signed-in cart and checkout redirects to the account, a USD-only commercial install selected PHP. It then found no PHP Philippine region, so it could neither price the catalog nor create a cart.

## Change

Direct carts select USD when `MERQLOOM_BOOTSTRAP_PROFILE=commercial` and either of these holds:
- the existing disposable simulation (`MERQLOOM_CHECKOUT_MODE=simulation` plus a disposable flag), unchanged
- the disposable account-mode proof: exactly `MERQLOOM_CHECKOUT_MODE=account` and `MERQLOOM_TEST_DISPOSABLE=yes`

Everything else stays PHP:
- supplier-proof purchases (`access`)
- demo and unset profiles
- any other mode
- the MQ-203a marker on its own in account mode

No new flag, and no change to:
- the simulation check
- the checkout redirect
- private route guards
- `selectPhilippineRegion`, which needs exactly one PH region in the currency and otherwise fails closed
- currency validation
- historical prices

Selling still needs a native USD calculated price for that variant, so a PHP-only variant cannot be added. The account mode keeps checkout unavailable: the checkout page and checkout action both redirect to `/store/account`.

## Tests (`scripts/c1-receipt.test.mjs`)

**Lightweight, no stack.** These load the real `cart-native.ts` and `checkout-mode.ts` through `node:module` `stripTypeScriptTypes` (transform mode), so they need Node 22.23.4. pg and ioredis are now imported only by the stack tests.

- **Currency matrix, 13 cases.** USD for the account proof and both simulation markers. PHP for:
  - account mode without a disposable flag, with only the MQ-203a marker, or with `MERQLOOM_TEST_DISPOSABLE=true`
  - no mode, another mode, or simulation without a disposable flag
  - the demo profile, or no profile
  - supplier-proof purchases, in account mode and in simulation
- **Region.** Exactly one PH region in the currency is selected. A PHP-only, US-only, ambiguous or empty list throws.

**Disposable stack.** This is the existing receipt runner, now `receiptStack(mode)`. The accepted simulation scenario runs unchanged.

The new account scenario, on production Next and native Medusa:
- Catalog and detail show USD 12.34. The PHP-only variant is unpriced and its Add is refused.
- Two units give USD 24.68. The cart is in the PH USD region.
- Updating to 3 gives USD 37.02. Adding one more of the same variant makes the same line 4, at USD 49.36.
- The signed-in account summary shows USD 49.36 for the line and the subtotal, and no PHP.
- `GET /store/checkout`, a checkout `prepare` and a checkout `complete` all redirect to `/store/account`.
- The cart row and its address are unchanged by checkout. Medusa gives a cart in a single-country region a country-only address at creation; that address is unchanged.
- No order link. The counts of orders, payments, payment collections, cart payment links and reservations are unchanged. The session stays `open`.

## Evidence, 20 December 2026

All runs used the first heavy slot, namespace `c1p4-opus`. The stack ran on an internal Docker network with no published port:
- PostgreSQL on tmpfs
- Redis aliased `mq-c1-s1b-redis`
- the app container aliased `mq-c1-s1b-api`, on the pinned Node 22.23.4 dependency image

Database `mq_c1_s1b_usd` carried the `merqloom.c1_receipt_disposable` marker, plus the Redis marker. Setup ran in this order:
1. commercial bootstrap migration, with the preflight before and its verify after
2. `c1-receipt-test.ts` fixture
3. backend started from source, with the Admin UI disabled in the container copy only

Secrets were random per run. Then:

| Run | Result |
| --- | --- |
| RED: base `cart-native.ts`, production build, new tests | the currency matrix fails (`account proof: 'php' !== 'usd'`); the account stack scenario fails at the catalog (no `USD 12.34`); the accepted simulation receipt test, the region test and the occupied-port test pass |
| Lightweight on base, in an isolated container with no network | the account-proof case fails; the region test passes |
| GREEN: candidate `cart-native.ts`, production build | 5 of 5 pass: currency matrix, region, occupied port, accepted simulation receipt (USD 27.18, retry, one order, one payment, one reservation), account mode |
| Storefront typecheck (`tsc --noEmit`) | passed |
| ESLint on `cart-native.ts` | no problems (the test file is outside the storefront lint base) |
| Storefront production build (`next build`) | passed for base and candidate |
| Cleanup | 0 containers and 0 networks with the `c1p4-opus` label; the env file was deleted |

The base red run used the first version of the account scenario. Its later cart-snapshot correction (see above) comes after the catalog assertion where base fails.

## Limits

- **Disposable proof only.** No live identity, provider, payment, transfer, supplier or deployment. The account session is a synthetic encrypted Auth0 cookie, as in the accepted receipt test.
- **Not a commercial rollout.** Commercial USD outside disposable flags still needs an owner-gated release.
- **PHP demo regression:** the lightweight matrix covers it, and hosted Foundation and Compose run the accepted demo. No separate demo stack run was done here.
- **Browser coverage** (rendered desktop and phone, no-JS) is Sonnet's C1-P4-T.
- **Hosted CI** does not run the disposable stack test.

Rollback: withhold or revert this PR. Without it, the account mode returns to PHP selection.
