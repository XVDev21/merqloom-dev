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

## Shared-device isolation

- Logout or expiry of a signed-in browser session drops the whole store session, cart and receipt. A `completing` order
  is the exception and keeps its existing recovery rules. Nothing is deleted in the store.
- Logout records the sign-in as revoked, so a replayed account cookie shows the signed-out view.
- Sign-out after a conflict disconnects the guest cart from this browser.
- Another buyer signing in on a linked session starts empty.
- A browser that never signed in keeps its guest cart when the logout route is opened.

## Limits

- **An adopted cart is read-only in the storefront.** The backend freezes intent carts and there is no owner
  authorization yet. Next backend scope: owner-authorized change and checkout of adopted carts.
- With the backend transfer proof on, guest line removal is blocked for every cart by the existing backend guard.
- The ready view still says "Your items are saved in this browser" above the account notice (entry-panel copy, unchanged).
- Sign-in while another cart request holds the session lock leaves that session unlinked and unchanged.
- A lost transfer response can leave cart controls visible until the next sign-in; the backend still refuses changes.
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

`guest-logout` needs no fixture and runs on its own.

## Checks run on 19 December 2026

- Render check 1/1; storefront `tsc`, production build and lint (0 errors, 1 existing warning).
- Browser phases all pass against the synthetic issuer: five widths in light and dark, keyboard focus, no JavaScript.
- With the flow off: catalog, cart-checkout and no-JS smokes and the mq106 Compose smoke pass.
- Fresh disposable databases: ownership suite 1 pass; transfer matrix 27 pass, 0 fail (each skips the other mode's test).
- Backend `tsc` and `medusa build` pass. No backend file changed.
- Adaptive verification: the requested check passes; its `pnpm` checks are blocked because `pnpm` is not on the host.
