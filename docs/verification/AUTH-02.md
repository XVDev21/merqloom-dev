# AUTH-02 · the cart after shopper sign-out (#179 F1)

## The fault

QA-01 (#179, finding F1) found a problem in the default install, where cart transfer is off and the account mode never ties the cart to an account. After a shopper signs out, the next person in the same browser still sees the cart, and a second shopper's account page shows it.

`buyerSignedOut` (`app/store/account/ownership.ts`) returned at once unless the C1 proof settings were all present. So the sign-out handler never disconnected the browser's cart session, and the `merqloom_session` cookie stayed.

## The change

Only the sign-out path changed, and only for the default mode (`ownershipEnabled()` false):
- `auth0.ts` reads the SDK session and passes `buyerSignedOut` one of three answers:
  - a current session: its `sid`, or `''` when it has none (the SDK stores an empty sid when the ID token names none: `auth-client.js`, `claims.sid || ""`);
  - a session read that fails while the browser still sends the SDK cookie (`merqloom_store_account`, or its numbered parts `__N`, or `.N` in older releases): `''`. That counts as signed in, with no sid to revoke;
  - no session, or a read failure without that cookie: `undefined`, a genuine guest.

  A read failure is not reported as a successful identity sign-out. The handler still runs the SDK's own sign-out and answers with whatever that answers.
- `buyerSignedOut` (`ownership.ts`) treats any current session as signed in. With a well-formed cart cookie, it calls the existing `disconnectSession(token)` marker and returns `true`.

Two separate protections follow from that:
- **Cookie removal.** Because `buyerSignedOut` returned `true`, the sign-out handler (`auth0.ts`) deletes the `merqloom_session` cookie on every way out, including a failed SDK sign-out. This browser then holds no cart token. The old tab, a refresh, the direct cart, the account page and the next shopper all start empty.
- **Late-write protection.** The Redis marker makes `browserSession` treat the old token as detached. A request already in flight that finishes with `saveSession` only extends the marker and cannot reconnect the token.

Nothing is deleted in Redis or in Medusa. The native cart stays as it was.

Rules kept:
- A browser without a sign-in session keeps its guest cart, so a link to the sign-out route cannot discard it.
- A missing or malformed cart cookie does nothing.

Unchanged:
- The proof mode: the sign-in is revoked, and only an account session is disconnected.
- Sign-in, adoption, expiry, merchant isolation, AUTH-01 and every guest flow.
- No new cross-device retrieval. F4 (a cart saved to the account shows empty in another browser) is not addressed.

## Checks

- `scripts/auth-02.test.mjs` (offline), 13 tests.
  - Six use the real `session.ts` and `ownership.ts` over an in-memory Redis:
    - the default-mode disconnect with nothing deleted;
    - a current sign-in with an empty sid;
    - a late write not reconnecting;
    - guest and malformed-cookie browsers kept;
    - a store outage still dropping the cookie;
    - proof mode unchanged.
  - Seven drive the real sign-out handler (`auth0.ts`) over those modules, with a stand-in SDK:
    - a current sign-in, with and without a sid;
    - an unreadable session with the SDK cookie, whole or in parts;
    - genuine guests (no session, or a read failure without the SDK cookie, including look-alike names);
    - a failed or throwing SDK sign-out, which still disconnects the cart and goes to recovery;
    - a missing or malformed cart cookie;
    - the checked cookie name matching the configured one;
    - proof mode with a read failure: nothing revoked, and a guest cart kept.

  Red first:
  - at 028cd11, the three default-mode sign-out cases failed;
  - at 48dcda7, the empty-sid case and the handler wiring failed;
  - at 8148b46, the read-failure and SDK-failure handler cases failed (the latter on its read-failure half).
- With `c1-receipt-privacy`, `c1-buyer-ownership`, `dx-a-accounts`, `auth-01` and `ci-offline-tests`: 62 of 62 pass. The only other failures are 3 stack tests that need the C1 proof settings and a database (`c1-ownership`, two in `c1-receipt`). They fail identically at 028cd11 and run in their stack runners.
- `tsc --noEmit` and `eslint src/app/store/account src/app/store/session.ts`: 0.
- Browser proof is independent: QA-02 (Co-Engineer) on the exact candidate. It covers Back before a reload, refresh, an old tab, the direct cart, the account page, a second shopper, a separate browser, no JavaScript, a late tab and a fresh Add.

## Limits

- **Missing or expired sign-in.** Sign-out without a current SDK session (`absoluteDuration` 3600, `rolling:false`) that the SDK reads without error cannot be told from a guest following a link. The expired cookie is gone by then. The cart is kept with the browser, as for a guest. A page still showing Sign out after expiry is therefore not covered. QA-02 probes it.
- **Session store failure.** If Redis fails during sign-out, the cookie is still deleted and the sign-out does not throw, but no marker is written. This browser no longer holds the token. A write already in flight could still save to it. That write sets no cookie, so this browser stays disconnected.
- **Unreadable sign-in session.** Most unreadable cookies are not errors. The SDK (`cookies.js` `decrypt`) returns no session for a cookie it cannot decrypt, that is malformed or that has expired (`ERR_JWE_DECRYPTION_FAILED`, `ERR_JWE_INVALID`, `ERR_JWT_EXPIRED`). Such a cookie, including one whose value was overwritten, is treated as a missing sign-in (above), and the cart is kept. Only when the session read throws (any other error) while the browser sends its cookie is the cart disconnected; no sign-in is revoked then, since there is no sid. In proof mode that browser is treated as before: nothing revoked, only an account session disconnected.
- **Failed SDK sign-out.** If the SDK sign-out itself fails, the cart cookie is still deleted and the marker set, while an Auth0 session may remain. This fails safe for privacy. QA-02 probes it.
- **Sign-out by link.** A GET to the sign-out route already ended the sign-in; it now also disconnects that browser's cart.
- **Back before a reload.** This depends on the browser not restoring the old cart page from its back-forward cache. The cart pages are `private, no-store`. This is proven in a browser by QA-02, not here.
- **Leaving without signing out.** A shopper who leaves without signing out keeps the cart with the browser, as before.

## Rollback

Revert the pull request. The marker keys expire with the session.
