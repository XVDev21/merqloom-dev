# F3 · cart removal in the ownership proof profile

## The fault

With `MERQLOOM_C1_CART_TRANSFER_PROOF=yes` the backend refuses every cart line removal with a 404 (`apps/backend/src/api/middlewares.ts`). The storefront still offered Remove, and read that 404 as "This cart is no longer available. Start a new cart to continue.", although the cart was intact (#179, F3).

## The change

Storefront only, keyed on the same setting the backend's refusal uses:
- the cart page shows "Items can’t be removed here. You can change quantities." in place of each Remove;
- a Remove posted from an older page, for a line that is really in the cart, is answered "Items can’t be removed from this cart. Your cart has not changed." and nothing is written to the store (the cart is still read).

The backend refusal is unchanged. Default installs keep Remove. An expired cart, a missing line and a cart saved to the account keep their own answers. Update is unchanged.

If a backend has the setting and a storefront does not, the old message still appears. Both disposable stacks that turn the proof on set it for both.

## Checks

- `node --test scripts/f3-cart.test.mjs` (the real cart page and action route; session and store calls are stand-ins). On `c2f8676` 2 of the 5 behaviour tests failed; now all pass.
- `node scripts/f3-runner.mjs <commit>`: browser run on a disposable stack with synthetic sign-in, both profiles.

## Not covered

- Adding a second finish and removing through the account page: there is no removal there.
- At 320px with 200% text the summary amount breaks across two lines ("970.0 / 0"). It does the same on `c2f8676` and is not changed here.
- Real provider sign-in, the USD commercial profile.
