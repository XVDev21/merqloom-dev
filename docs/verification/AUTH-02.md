# AUTH-02 · the cart after shopper sign-out (#179 F1)

## The fault

QA-01 (#179, finding F1) found a problem in the default install, where cart transfer is off and the account mode never ties the cart to an account. After a shopper signs out, the next person in the same browser still sees the cart, and a second shopper's account page shows it.

`buyerSignedOut` (`app/store/account/ownership.ts`) returned at once unless the C1 proof settings were all present. So the sign-out handler never disconnected the browser's cart session, and the `merqloom_session` cookie stayed.

## The change

Only `buyerSignedOut` changed, and only for the default mode (`ownershipEnabled()` false):
- On an explicit sign-out with a current sign-in session (the SDK session's `sid`) and a well-formed cart cookie, it calls the existing `disconnectSession(token)` marker and returns `true`.
- The sign-out handler (`auth0.ts`, unchanged) then deletes the cart cookie on every way out, including a failed sign-out.
- The marker makes `browserSession` treat the session as detached, so a late write from a request already in flight (`saveSession`) cannot reconnect it.
- Nothing is deleted in Redis or in Medusa. The native cart stays as it was.

Rules kept:
- A browser without a sign-in session keeps its guest cart, so a link to the sign-out route cannot discard it.
- A missing or malformed cart cookie does nothing.
- If the session store fails, the cookie is still dropped and the sign-out does not throw. The marker is then missing, but this browser no longer holds the token.

Unchanged:
- The proof mode: the sign-in is revoked, and only an account session is disconnected.
- Sign-in, adoption, expiry, merchant isolation, AUTH-01 and every guest flow.
- No new cross-device retrieval. F4 (a cart saved to the account shows empty in another browser) is not addressed.

## Checks

- `scripts/auth-02.test.mjs` (offline, the real `session.ts` and `ownership.ts` over an in-memory Redis), 6 tests:
  - the default-mode disconnect with nothing deleted;
  - a late write not reconnecting;
  - guest and malformed-cookie browsers kept;
  - a store outage still dropping the cookie;
  - proof mode unchanged;
  - the sign-out handler wiring.

  Red first at 028cd11: 3 of 6 failed, the three default-mode sign-out cases.
- With `c1-receipt-privacy`, `c1-buyer-ownership`, `dx-a-accounts`, `auth-01` and `ci-offline-tests`: everything passes. The only failures are 3 stack tests that need the C1 proof settings and a database (`c1-ownership`, two in `c1-receipt`). They fail identically at 028cd11 and run in their stack runners.
- `tsc --noEmit` and `eslint src/app/store/account src/app/store/session.ts`: 0.
- Browser proof is independent: QA-02 (Co-Engineer) on the exact candidate. It covers Back before a reload, refresh, an old tab, the direct cart, the account page, a second shopper, a separate browser, no JavaScript, a late tab and a fresh Add.

## Limits

- Back before a reload depends on the browser not restoring the old cart page from its back-forward cache. The cart pages are `private, no-store`. This is proven in a browser by QA-02, not here.
- A shopper who leaves without signing out keeps the cart with the browser, as before. Ending it then is expiry's job.

## Rollback

Revert the pull request. The marker keys expire with the session.
