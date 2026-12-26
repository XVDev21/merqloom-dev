# AUTH-02 · the cart after shopper sign-out (#179 F1)

## The fault

QA-01 (#179, finding F1) found a problem in the default install, where cart transfer is off and the account mode never ties the cart to an account. After a shopper signs out, the next person in the same browser still sees the cart, and a second shopper's account page shows it.

`buyerSignedOut` (`app/store/account/ownership.ts`) returned at once unless the C1 proof settings were all present. So the sign-out handler never disconnected the browser's cart session, and the `merqloom_session` cookie stayed.

## The change

Only the sign-out path changed, and only for the default mode (`ownershipEnabled()` false):
- `auth0.ts` reads the SDK session and passes `buyerSignedOut` one of three answers:
  - a current session: its `sid`, or `''` when it has none (the SDK stores an empty sid when the ID token names none: `auth-client.js`, `claims.sid || ""`);
  - no readable session while the browser still sends the SDK cookie: `''`. That covers no session, a cookie the SDK cannot decrypt or that has expired (`decrypt()` returns null), and a read that throws. The cookie is `merqloom_store_account`, its numbered parts `__N`, or `.N` in older releases;
  - no readable session and no such cookie (look-alike names do not count): `undefined`, a genuine guest.

  Addendum A (Xyrel approved): the cookie's presence is only a cleanup signal for this browser's cart. It proves no identity, authorizes nothing and revokes nothing, since there is no sid. The handler still runs the SDK's own sign-out and answers with whatever that answers; it claims no provider sign-out of its own.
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

- `scripts/auth-02.test.mjs` (offline), 14 tests.
  - Six use the real `session.ts` and `ownership.ts` over an in-memory Redis:
    - the default-mode disconnect with nothing deleted;
    - a current sign-in with an empty sid;
    - a late write not reconnecting;
    - guest and malformed-cookie browsers kept;
    - a store outage still dropping the cookie;
    - proof mode unchanged.
  - Eight drive the real sign-out handler (`auth0.ts`) over those modules, with a stand-in SDK:
    - a current sign-in, with and without a sid;
    - a read error with the SDK cookie, whole or in parts;
    - no session (damaged or expired) with the SDK cookie, whole or in parts;
    - genuine guests: no session or a read error, without the SDK cookie or with only look-alike names;
    - a failed or throwing SDK sign-out, which still disconnects the cart and goes to recovery;
    - a missing or malformed cart cookie;
    - the checked cookie name matching the configured one;
    - proof mode with a read error or no session: nothing revoked, and a guest cart kept.

  Red first:
  - at 028cd11, the three default-mode sign-out cases failed;
  - at 48dcda7, the empty-sid case and the handler wiring failed;
  - at 8148b46, the read-failure and SDK-failure handler cases failed (the latter on its read-failure half);
  - at ae74cec, the no-session-with-cookie case failed.
- With `c1-receipt-privacy`, `c1-buyer-ownership`, `dx-a-accounts`, `auth-01` and `ci-offline-tests`: 63 of 63 pass. The only other failures are 3 stack tests that need the C1 proof settings and a database (`c1-ownership`, two in `c1-receipt`). They fail identically at 028cd11 and run in their stack runners.
- `tsc --noEmit` and `eslint src/app/store/account src/app/store/session.ts`: 0.
- Browser proof is independent: QA-02 (Co-Engineer) on the exact candidate; its d4e2d87 pass predates addendum A and does not count for the final head. It covers Back before a reload, refresh, an old tab, the direct cart, the account page, a second shopper, a separate browser, no JavaScript, a late tab and a fresh Add.

## Limits

- **Cookie already gone.** A browser that has already discarded the SDK cookie (for example its own expiry) cannot be told from a guest following a link to sign-out, so the cart is kept with the browser. No expiry setting was changed (`absoluteDuration` 3600, `rolling:false`).
- **Session store failure.** If Redis fails during sign-out, the cookie is still deleted and the sign-out does not throw, but no marker is written. This browser no longer holds the token. A write already in flight could still save to it. That write sets no cookie, so this browser stays disconnected.
- **Unreadable sign-in session.** With the SDK cookie still sent, the cart is disconnected but no sign-in is revoked, since there is no sid. In proof mode that browser is treated as before: nothing revoked, only an account session disconnected.
- **Failed SDK sign-out.** If the SDK sign-out itself fails, the cart cookie is still deleted and the marker set, while an Auth0 session may remain. This fails safe for privacy. QA-02 probes it.
- **Sign-out by link.** A GET to the sign-out route already ended the sign-in; it now also disconnects that browser's cart.
- **Back before a reload.** This depends on the browser not restoring the old cart page from its back-forward cache. The cart pages are `private, no-store`. This is proven in a browser by QA-02, not here.
- **Leaving without signing out.** A shopper who leaves without signing out keeps the cart with the browser, as before.

## Rollback

Revert the pull request. The marker keys expire with the session.
