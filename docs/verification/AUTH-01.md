# AUTH-01 · shopper sign-in at a loopback alias

Released by Astra on 26 December 2026 (START record `20261226-ASTRA-ENV-AUTH01-D3B-VIS02-START.md`, approved by Xyrel). Base `6c114c4`.

## The fault

A local preview answers at both `localhost:18000` and `127.0.0.1:18000`. The shopper sign-in is bound to one address, `APP_BASE_URL` (`http://localhost:18000` in the preview), because the Auth0 callback and its cookies belong to that origin. `handleBuyerAuth` in `auth0.ts` therefore answers its fixed 503 ("Buyer sign-in is unavailable at this address.") for any other host. So on `127.0.0.1:18000` the store works but Sign in, Create account and Google all fail. Store cookies are host-only, so a cart made at one name cannot be seen at the other.

The guard is right and stays as it is. What was missing was a way to bring a fresh shopper to the configured address before anything was stored at the alias.

## The change

`apps/storefront/src/app/store/account/shopper-origin.ts` decides, in `freshEntry`, whether a request is a fresh shopper entry at an alias. All of these must hold:

- `appOrigin()` from `auth0.ts` (unchanged, now exported) accepts `APP_BASE_URL` as plain HTTP on a loopback name, which needs `MERQLOOM_LOOPBACK_HTTP=true`. An HTTPS or unusable address turns the move off.
- The `Host` header is exactly one of the other loopback names (`localhost`, `127.0.0.1`, `[::1]`) with the same port. Any other host or port is left alone. The target is built from `APP_BASE_URL`, never from the request.
- The method is GET or HEAD. Writes are never moved.
- The path is a store page (`/store` and plain segments below it, not `…/action`), or the shopper login route. The callback and logout routes are not moved, and the callback is not widened.
- The browser holds no shopper state at the alias: no `merqloom_session`, `merqloom_buyer` or `merqloom_store_account` cookie. A test holds this list equal to the three cookie names in the source.

The path is kept as it is. Only the store's own page options cross, by route, each checked as its page reads it, and re-encoded:
- the catalog (`/store`): `q` (1 to 100 characters, no control characters), `collection` (`[A-Za-z0-9._~-]`, up to 128) and `page` (2 to 10000);
- a product page (`/store/<handle>`): the same, plus `variant` (`[A-Za-z0-9_-]`, up to 128).

A product link that names its `variant` twice, empty or badly is not moved at all: dropping the variant would let the page pick the first one, where it otherwise shows that a finish must be chosen. The page answers at the alias with that choice and no Add (Astra's review of `612be1f`). In the same way, a single over-long or control-character search, or a single collection name outside the allowlist, is not moved: the catalog would cut the search or show the collection as unavailable, where dropping it would show every product (Astra's decision on `fd0afa8`). A well-formed unknown collection moves and shows the normal unavailable state. The proxy fetches nothing.

Every other name is dropped, codes and tokens included, as are a name given twice and any option on the cart, checkout, account, support or deeper pages. A fresh shopper has no cart or account there, so their messages do not apply. (Astra's review of `e97610f`.) For login, only `mode=signup`, `provider=google|apple` and `returnTo` are kept. `returnTo` is validated by `shopperReturn` and falls back to `/store`, as the sign-in route itself does.

**Why a route handler answers (addendum B).** Next 16.5.3 rewrites any Location a proxy answers into a relative one when its host is the server's own listen host. It does this in `server/web/adapter.js` and again in `server/lib/router-utils/resolve-routes.js`. The first after run at `801579d`, where APP_BASE_URL was the listen host, looped with `ERR_TOO_MANY_REDIRECTS`. So a route handler, `app/shopper-redirect/route.ts`, answers the move: a route handler's Location is sent as given.

**Why a one-use pass (addenda C and D).** a4824c7 refused the handler path in the proxy. That failed live: Next runs the proxy again for its own rewrite target, with the same headers as a direct request. Next also returns the rewrite URL to the browser in `x-middleware-rewrite`. Both were shown in an isolated Next 16.5.3 app; see `.git/merqloom-handoffs/auth-01-optB-proof-20261226/EVIDENCE.md`.

So, on a qualifying request (`shopperOriginRewrite`), the proxy:
- creates 32 random bytes;
- stores `{host, page, method}` under them in the existing session Redis (`sessionRedis()`), `NX EX 10`;
- rewrites to the bare `/shopper-redirect`, passing the pass only as an overridden request header (`x-merqloom-origin-pass`). The pass is never in a URL, Location, cookie or log. The page is not in the URL either: the first live run at `1cbc8ea` carried it there, and Next decoded the rewrite query once more before the handler read it, so a sign-in link with an encoded `returnTo` no longer matched its record and was refused. The page now lives in the record only.

The handler (`shopperOriginAnswer`):
- consumes the pass first with `GETDEL`, so it works once;
- checks the recorded host is an alias of the configured address. Next gives the handler the rewrite target's host, so the host is read from the record, never from `Host` or `x-forwarded-host`;
- refuses any query on the handler path, checks the method matches, and that the recorded page is still a fresh entry for that host with this browser's cookies;
- then answers an absolute `private, no-store` 303 to `APP_BASE_URL` + page.

Everything else gets a private 404 with no Location: a direct request with or without a page, a guessed, replayed, expired or mismatched pass, or any query on the handler path. If Redis does not answer within 500 ms, or is down, nobody is moved and the alias page answers itself, with no loop. The proxy matches `/shopper-redirect` exactly and lets it straight through. POST and other writes are not exported. No Next configuration changed. Nothing moves a session or cart.

`proxy.ts` now also matches `/store` and `/store/:path*` so that fresh entries reach the check. A request that is not moved and is not one of the paths the proxy handled before passes straight through (`routed()`).

## Existing alias carts (addendum A, approved by Xyrel)

A browser that already has a cart or sign-in at the alias is not moved, so its cart is never silently abandoned. Browsing and the cart keep working there. When it starts a shopper sign-in at the alias, the proxy (`shopper-recovery.ts`, `recoveryRedirect`) answers a 303 to `/store/account/recovery` on the same address, carrying only the approved login options. The Location is absolute (addendum E): the configured protocol, the request's own host once `aliasOf` has accepted it exactly (name and port), the fixed recovery path and the login options. A relative Location made the sign-in answer 500. Next 16.5.3 parses a proxy's Location with no base (`server/web/adapter.js`), and `NextURL` rejects a bare path with `ERR_INVALID_URL`. The offline tests do not run that adapter, and the first native browser run to reach the step, at `356c7e5`, showed it. Next normalizes `127.0.0.1` to `localhost` on both sides, so it sends the answer on relative to the browser's own address, in both directions. It applies only on the login route, to GET, on a supported alias, and only with one of the three store cookies.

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

- `scripts/auth-01.test.mjs` (offline, real `next/server`, the real `appOrigin`): fresh pages and the deep variant link, exact aliases and ports, the login options and return validation, the per-route page options mixed with unknown names, codes and tokens, the target independent of the request host, alias state left in place, writes, callback, logout and other pages untouched, production and unusable configurations unchanged, proxy wiring and the cookie list.
- `scripts/mq401-headers.test.mjs`: new rows `A15 recovery` (GET `/store/account/recovery` with a cookie at the configured address, private 307 to `/store/account`) and `A15 origin` (direct GET `/shopper-redirect`, private 404). The inventory test runs in CI; the live rows run in `mq401-runner --group headers`.
- `node scripts/dx-a-runner.mjs --auth01`: the real stack, reached at `localhost:8000` while `APP_BASE_URL` is `http://127.0.0.1:8000`, which is also the listen host. It covers:
  - the raw answers: one absolute 303 for GET and HEAD, the target answering 200, and the browser's redirect chain being exactly one hop;
  - no pass-like value in any move's headers;
  - duplicate, malformed and empty variant links stay at the alias showing the choice and no Add; the valid variant moves and is the one chosen (screenshots `auth01-variant-*`);
  - an over-long search and a refused collection on the catalog stay at the alias, the search cut to 100 characters and the collection unavailable (screenshots `auth01-catalog-*`);
  - direct handler requests refused at both addresses, GET and HEAD, with a valid page, a guessed pass or none;
  - Next's trailing-slash answer for `/shopper-redirect/` recorded;
  - a write at the alias not moved;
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
- Then the same storefront restarts with `APP_BASE_URL=http://localhost:8000` (names reversed, the alternate host):
  - one hop from 127.0.0.1;
  - direct handler requests refused at both addresses;
  - sign-in completing at localhost;
  - a cart held at 127.0.0.1 shown the recovery page with the right addresses.
- `node scripts/dx-a-runner.mjs --auth01 --before 6c114c4`: records what the base build does at the alias (red). The failed run at `801579d` is the red evidence for the loop.

## Limits

- `[::1]`, unknown hosts and ports, and `MERQLOOM_LOOPBACK_HTTP` off are covered by the offline tests only. The proof storefront listens on IPv4, and a browser cannot choose its Host header.
- The preview also has to be reached at `localhost:18000` for sign-in to work. Changing the preview's own `APP_BASE_URL` is not part of this task.

## Rollback

Revert this PR. Only `proxy.ts`, the one `export` in `auth0.ts`, the new `shopper-origin.ts`, `shopper-recovery.ts`, `recovery/page.tsx` and `app/shopper-redirect/route.ts`, the tests, the two header rows, the browser spec and runner mode, and this record change.

## Runs
