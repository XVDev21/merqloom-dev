# AUTH-01 · shopper sign-in at a loopback alias

Released by Astra on 26 December 2026 (START record `20261226-ASTRA-ENV-AUTH01-D3B-VIS02-START.md`, approved by Xyrel). Base `6c114c4`.

## The fault

A local preview answers at both `localhost:18000` and `127.0.0.1:18000`. The shopper sign-in is bound to one address, `APP_BASE_URL` (`http://localhost:18000` in the preview), because the Auth0 callback and its cookies belong to that origin. `handleBuyerAuth` in `auth0.ts` therefore answers its fixed 503 ("Buyer sign-in is unavailable at this address.") for any other host. So on `127.0.0.1:18000` the store works but Sign in, Create account and Google all fail. Store cookies are host-only, so a cart made at one name cannot be seen at the other.

The guard is right and stays as it is. What was missing was a way to bring a fresh shopper to the configured address before anything was stored at the alias.

## The change

`apps/storefront/src/app/store/account/shopper-origin.ts` exports `shopperOriginRedirect(request)`. `proxy.ts` calls it first. It answers a 303 to the configured address only when all of these hold:

- `appOrigin()` from `auth0.ts` (unchanged, now exported) accepts `APP_BASE_URL` as plain HTTP on a loopback name, which needs `MERQLOOM_LOOPBACK_HTTP=true`. An HTTPS or unusable address turns the redirect off.
- The `Host` header is exactly one of the other loopback names (`localhost`, `127.0.0.1`, `[::1]`) with the same port. Any other host or port is left alone. The target is built from `APP_BASE_URL`, never from the request.
- The method is GET or HEAD. Writes are never redirected.
- The path is a store page (`/store` and plain segments below it, not `…/action`), or the shopper login route. The callback and logout routes are not moved, and the callback is not widened.
- The browser holds no shopper state at the alias: no `merqloom_session`, `merqloom_buyer` or `merqloom_store_account` cookie. A test holds this list equal to the three cookie names in the source.

The path is kept as it is. A page query is kept when it is plain (`[A-Za-z0-9_=&%+.*-]`, at most 256 characters); otherwise it is dropped. For login, only `mode=signup`, `provider=google|apple` and `returnTo` are kept, with `returnTo` validated by `shopperReturn` and falling back to `/store` as the sign-in route itself does. The answer is `private, no-store` and sets no cookie. Nothing moves a session through a URL.

`proxy.ts` now also matches `/store` and `/store/:path*` so that fresh entries reach the check. A request that is not redirected and is not one of the paths the proxy handled before passes straight through (`routed()`).

## Existing alias carts (addendum A, approved by Xyrel)

A browser that already has a cart or sign-in at the alias is not moved, so its cart is never silently abandoned. Browsing and the cart keep working there. When it starts a shopper sign-in at the alias, the proxy (`shopper-recovery.ts`, `recoveryRedirect`) answers a 303 to `/store/account/recovery` on the same address, using a relative Location and only the approved login options. It applies only on the login route, to GET, on a supported alias, and only with one of the three store cookies.

The page (`store/account/recovery/page.tsx`) reuses the account page's existing styles. Nothing new is styled.
- It is titled "Sign in at the store's address" and names both addresses.
- It says: "Any cart you started at <alias> stays at this address. It does not move to <configured> when you sign in there." It never claims a cart exists.
- It has two plain links:
  - **Continue to sign in:** `APP_BASE_URL` + the login route + the validated options;
  - **Return to cart:** `/store/cart`, relative, so it keeps the current address.

The page has no form and no script. It is `private, no-store` and not indexed. Shown to anyone else (no store state, the configured address, another host or production), it redirects to `/store/account`. Nothing moves a cart or session between addresses, and no identifier goes in a URL.

Rejected before approval: moving the cart through a one-time URL token (session transfer via URL), and redirecting regardless (silent loss of the alias cart).

## Checks

See "Runs" below for results at the submitted head.

- `scripts/auth-01.test.mjs` (offline, real `next/server`, the real `appOrigin`): fresh pages and the deep variant link, exact aliases and ports, the login options and return validation, plain queries, the target independent of the request host, alias state left in place, writes, callback, logout and other pages untouched, production and unusable configurations unchanged, proxy wiring and the cookie list.
- `node scripts/dx-a-runner.mjs --auth01`: the real stack, reached at `localhost:8000` while `APP_BASE_URL` is `http://127.0.0.1:8000`. It covers:
  - a deep product link with a variant;
  - add to cart, quantity 2 and the subtotal;
  - the guest cart carried to the account on sign-in;
  - the alias sign-in link with its return page;
  - sign-up, cancel and retry;
  - sign-out and Back;
  - refused return targets;
  - callback and logout still 503;
  - merchant pages not moved;
  - a populated synthetic cart (last variant, quantity 2, subtotal) kept at the alias;
- the header sign-in reaching the recovery page with its return page;
- keyboard order and focus;
- Return to cart keeping the same cart;
- Back;
- cancel and complete at the configured address, with nothing crossing either way and the alias cookies unchanged;
- a fresh browser refused the page;
- no script;
- 200% text at 320, 390 and 768;
  - the moved product page and the alias sign-in with a cart held, at 320, 390, 768, 1280 and 1440 in light, dark and system.
- `node scripts/dx-a-runner.mjs --auth01 --before 6c114c4`: records what the base build does at the alias (red).

## Limits

- `[::1]` is covered by the offline test only. The proof storefront listens on IPv4.
- The preview also has to be reached at `localhost:18000` for sign-in to work. Changing the preview's own `APP_BASE_URL` is not part of this task.

## Rollback

Revert this PR. Only `proxy.ts`, the one `export` in `auth0.ts`, the new `shopper-origin.ts`, `shopper-recovery.ts` and `recovery/page.tsx`, the tests, the browser spec and runner mode, and this record change.

## Runs
