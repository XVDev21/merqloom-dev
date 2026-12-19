# C1-S2c · storefront ownership consumer

Disposable proof only. Nothing here is enabled by default and no live identity provider is used.

## What it does

After the Auth0 SDK verifies a callback, the storefront server resolves the buyer binding and, for a guest cart already
bound to this browser session, requests one transfer over the private channel. The outcome is held in the server-side
session and shown through the C1-ENTRY allowlist: `200 adopted` → ready, `409 BUYER_CART_CONFLICT` → conflict, anything
else → denied. Nothing is retried automatically. A later explicit sign-in repeats the same intent with a fresh signature.

The checkout session token is replaced after every verified login. Query parameters and posted state are never read.

## Configuration (storefront)

`MERQLOOM_C1_CART_TRANSFER_PROOF=yes`, `MERQLOOM_C1_BINDING_SECRET`, `_ISSUER`, `_STORE`, `_CHANNEL`, matching the
backend. The issuer must equal `https://$AUTH0_DOMAIN/`. If any is missing, the account behaves as before.
`compose.yaml` does not pass these, so the normal local stack and any deployment leave the flow off.

## Account-owned carts

The cart, checkout and cart-action routes never show an owned cart's contents, because the buyer sign-in cookie does not
reach them. Only the account page does, after a current Auth0 session with the linked subject, an unrevoked sign-in, a
fresh binding resolve returning the same customer, and native ownership of the cart. Any doubt, including a timeout,
disconnects the cart from this browser and shows the denied view. Nothing is deleted in the store. The same check runs
after a sign-in that did not end in adoption.

## Shared-device isolation

- Logout or expiry of a signed-in browser session drops the whole store session, cart and receipt. A `completing` order
  is the exception and keeps its existing recovery rules, so until another buyer signs in, anyone at that browser can check
  its status and see the receipt. Nothing is deleted in the store.
- Logout records the sign-in as revoked, so a replayed account cookie shows the signed-out view.
- Sign-out after a conflict disconnects the guest cart from this browser.
- Another buyer signing in on a linked session starts empty.
- Another buyer also never takes over an uncertain (`completing`) order, linked or not. Its record stays on the server
  so it can still complete, but this browser no longer holds its cookie. A guest who signs in while their own order is
  uncertain is treated the same way, because the server cannot tell the two apart.
- A browser that never signed in keeps its guest cart when the logout route is opened.

## Limits

- **An adopted cart is read-only in the storefront, and shown only on the account page.** The backend freezes intent carts and there is no owner
  authorization yet. Next backend scope: owner-authorized change and checkout of adopted carts.
- With the backend transfer proof on, guest line removal is blocked for every cart by the existing backend guard.
- Sign-in while another request holds the session lock leaves your own or a guest session unlinked, unrotated and
  unchanged. Another buyer's linked or uncertain session is instead replaced with a fresh one.
- After a lost transfer response the cart page recognises the owned cart from native ownership; nothing retries the transfer.
- An owned cart disconnected by a failed check is not reconnected by a later sign-in.
- Not tested: a live Auth0 tenant, screen readers, a transport failure between storefront and backend (simulated by
  clearing the recorded outcome).

## Running the proof

1. Render check: `node --test scripts/c1-buyer-ownership.test.mjs` with the storefront dependencies installed.
2. Synthetic issuer, on an internal network with the alias `buyer.example.test`, never published:
   `node scripts/c1-buyer-ownership.test.mjs issuer key.pem cert.pem`. The storefront trusts `cert.pem` through
   `NODE_EXTRA_CA_CERTS`.
3. Backend on a disposable `c1_buyer_binding_fresh` database, migrated with `MERQLOOM_C1_BINDING_PROOF=yes` set, plus a
   production storefront build at `http://127.0.0.1:28000`.
4. `scripts/c1-buyer-ownership-browser.js`, one phase per run (`?phase=…&run=<unique>`). Between phases, change only the
   disposable data:

| Before phase | Fixture step |
|---|---|
| `main` (after `bind`) | give buyer `<run>-empty@example.test` an empty cart |
| `recover` (after `adopt`) | set the session's recorded outcome to `denied` and remove `adopted` |
| `adopted-revoked`, `revoked` | set `revoked_at` on the binding for subject `<run>\|c`, `<run>\|a` |
| `expired` (after `adopt`) | set the session's `account.expiresAt` to the past |
| `receipt-left` (after `receipt`) | store a synthetic completed order in that session |
| `pending-left` (after `pending`) | set that guest session's phase to `completing` |
| `revoked-quiet` (after `adopt`) | set `revoked_at` for `<run>\|c`, with and without the `recover` fixture first |
| `handover-a` | backend transfer proof off; run `node scripts/c1-buyer-ownership.test.mjs hold <backend-url>` beside the storefront, point `MEDUSA_BACKEND_URL` at port 9100, then `POST /__hold` |
| `handover-b` (after `handover-a`) | nothing, or with `&locked=1` hold the uncertain session's `:lock` key for 30 seconds |

`guest-logout` needs no fixture and runs on its own.

## Checks run on 19 December 2026

- Render check 1/1; storefront `tsc`, production build and lint (0 errors, 1 existing warning).
- Browser phases all pass against the synthetic issuer: five widths in light and dark, keyboard focus, no JavaScript.
- With the flow off: catalog, cart-checkout and no-JS smokes and the mq106 Compose smoke pass.
- Fresh disposable databases: ownership suite 1 pass; transfer matrix 27 pass, 0 fail (each skips the other mode's test).
- Backend `tsc` and `medusa build` pass. No backend file changed.
- Adaptive verification: the requested check passes; its `pnpm` checks are blocked because `pnpm` is not on the host.
