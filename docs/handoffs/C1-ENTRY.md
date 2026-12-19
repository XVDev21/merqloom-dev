# C1 entry v1 · 18 December 2026

Xyrel released development after [C0](../verification/C0-READINESS.md). Claude remains on standby until Xyrel requests onboarding. Astra owns C1-A and C1-U, Sol independently reviews them. Sol owns S1 and S2, Astra reviews. Each task starts only on direct release after the prior dependency merges. [ADR-008](../decisions/ADR-008-commercial-pilot.md) governs money and authority.

## EntryView v1

Use the [synthetic cases](c1-entry.json) as the complete state and destination allowlist. The private server view contains version 1, audience, state and action path. Resolve paths from the pair on the server. Ignore supplied redirect targets. Render the existing cart summary separately only after verifying ownership. No tokens, IDs, contact details or native Admin access travel in this view. Return private no-store responses.

- Use buyerRoutes.login for signed-out and expired buyers. The supplier proof login is excluded. Buyer sign-in returns to /store/account. Resolve verified issuer and subject to a single scoped Medusa customer. Rotate the session. Transfer only a proven guest cart once, preserving finish, quantity and native totals. On conflicting ownership or existing account cart, preserve both, deny implicit replacement and require resolution. Cancel leaves the guest cart intact. Logout or expiry disconnects private carts on shared devices. A fresh login must recheck ownership.
- Merchant sign-in returns to /onboarding. Waiting grants no store rights. Assigned requires live applicant, store and operator binding on each access. Denied clears private views. Revocation wins over stale saves. Native Admin needs its own sign-in. Email equality grants no authority.
- Unavailable offers explicit retry of a read. Retry disables repeated submissions while pending and announces progress. No automatic mutation replay. Expired requests require fresh sign-in. Test two isolated browsers, replay, cancellation, stale cookies, cross-role denial and restart with a synthetic issuer before integration. Public purchase remains disabled.

## EntryView v1.1 · account cart conflict · 19 December 2026

v1.1 amends this contract. The v1 behaviour above is unchanged: preserve both carts, deny implicit merge or replacement and require resolution. The `version` field in EntryView and its [synthetic cases](c1-entry.json) is the wire version and stays 1. The allowlist gains one pair, reusing the destination that `denied` and `cancelled` already allow:

```json
{"version":1,"audience":"buyer","state":"conflict","action":"/store/cart"}
```

No current code emits or reads it. It needs the producer and consumer releases below.

### When it applies

All of these hold on the current request:

- The signed assertion, buyer binding and guest-cart proof pass, and the binding is not revoked.
- The candidate cart is an open guest cart from this browser session, in the expected store, channel, region and currency, with no completion in progress.
- The mapped customer has another open cart in this store and channel. Currency and item count do not matter, so an empty account cart still counts.
- No saved transfer intent for the candidate is admitted, completed or unresolved.

Every other failure keeps the neutral denial, including a foreign-owned or unknown cart, another buyer's intent, wrong scope, revocation, changed terms and an uncertain transfer. Conflict is evaluated after ownership checks, so it never reports whether another person's cart exists. A conflict writes no intent and changes no cart, line, owner or price.

### What the buyer gets

The view states that the account already has an open cart, that nothing was merged or replaced, and that the items in this browser are still in the guest cart. It does not claim the account cart has items, and it shows none of its ID, contents, totals or dates. No contact details appear beyond the existing signed-in identity line.

Permitted actions:

1. Return to the guest cart at `/store/cart`. It stays usable under this browser session with its variants, quantities and currency.
2. Sign out, using the existing buyer logout route.

v1.1 offers no merge, replace, delete, discard, choose-a-cart, view-account-cart or retry control. Reloading the view never calls transfer. A later sign-in evaluates again from current native state.

### Keyboard and no-JS

Render the view on the server from state bound to the verified buyer and browser session. A query parameter, client state or supplied redirect cannot set it. Without JavaScript the heading, explanation and both actions are present. The two actions are native links in reading order with visible focus. Nothing traps or moves focus, opens a modal, times out or redirects on its own. Return private no-store responses. Logout or expiry removes the state, and another buyer on the same device never sees it.

### Ownership

| Part | Owner and release | Obligation |
| --- | --- | --- |
| Producer signal | Sol, separate backend release, Astra or acting lead reviews | The private transfer route answers HTTP 409 with only `{"code":"BUYER_CART_CONFLICT"}` for the conditions above. All other denials keep their current neutral response. |
| Consumer wiring | Sol, C1-S2c | Verify the response over the private server channel, hold the state server-side, keep the guest cart bound to the browser session and resolve the action from the allowlist. |
| Interface | C1-U writer named at release, independent review | Present the view and its two actions. No commerce rules in the interface. |

Acceptance adds `conflict-signal` and `conflict-view` in [ownership cases](c1-ownership.json). `active-cart-conflict` still governs preservation.

### Decided by Xyrel, 19 December 2026

Recorded in the [decision register](../governance/DECISION_REGISTER.md).

- **Empty or old account carts.** Any open account cart, including an empty one, blocks guest adoption. A buyer can stay blocked on every sign-in because v1.1 has no way to view or release that cart.
- **Guest cart after sign-out from a conflict.** Disconnect it from the browser session without deleting it, so the next person on a shared device does not receive it. The earlier buyer also loses browser access to it.

## C1-S1a · clean bootstrap

Astra owns this contract on docs/c1-entry at f5e3c93 in ~/merqloom-c1-entry. Sol starts feat/c1-commercial-bootstrap in ~/merqloom-c1-s1 from the verified main merge containing this contract. Record that SHA before editing. Reserve only these files under apps/backend/src/migration-scripts, initial-data-seed.ts, mq102-catalog.ts and mq202-supplier-location.ts, plus apps/backend/src/lib/commercial-bootstrap.ts, apps/backend/src/scripts/c1-bootstrap-test.ts, scripts/c1-bootstrap.test.mjs docs/verification/C1-BOOTSTRAP.md, scripts/container/backend-dev.sh and scripts/container/bootstrap-preflight.cjs for the startup guard. No schema migrations, CI, Compose, env templates or shared runner edits. Report any required scope adjustment before editing additional paths.

1. Run the profile guard before migration on every container start and verify the resulting topology before serving. Document supported CLI entry and reject unsafe direct usage where feasible. Trace db:migrate including script ordering, container startup, publishable key lookup and upgrade assumptions. Reproduce demo contamination on a clean disposable database. Record counts without secrets.
2. Use explicit MERQLOOM_BOOTSTRAP_PROFILE=commercial for the isolated proof. Unset preserves existing demo startup. Reject unknown values before writes. Never switch an initialized database between profiles. Prove profile consistency even when migration scripts are skipped on rerun, or report that limitation before proceeding. No retained startup.
3. Provision native store, channel, PH region, default USD and scoped publishable key via supported workflows. No enabled foreign delivery, invented rates, demo products, users, orders or dispatches. Verify exact links and stable IDs after two runs and interrupted retry. Fail safely on ambiguity. Exercise actual provisioning twice independently of migration bookkeeping.
4. Verify a separate disposable demo upgrade preserves PHP amounts, inventory and order links. Add a synthetic variant only after proving clean counts. USD 12.34 × 2 yields USD 24.68 merchandise subtotal. Missing USD price cannot use PHP. Record commands, expected and actual counts, failure recovery and limitations. Run adaptive checks, backend types, build and focused tests. Submit an open PR for Astra with four Foundation and Compose checks on its final head.
5. Stop on a retained target, uncertain isolation, data conversion, provider dependency or owner decision. Stop the disposable runner and discard only its verified isolated resources. Revert code by reviewed PR. Never delete retained records.

S1b separately reserves receipt currency, replay and isolated USD simulated order proof. S2 follows for identity. C1-U and integration follow the reviewed producer. C1 remains open through all gates in the [plan](../roadmap/COMMERCIAL_PILOT.md). No external tenant calls, payments, delivery or deployment.
