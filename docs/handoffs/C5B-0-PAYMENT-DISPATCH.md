# C5b-0 · Dispatch waits for a verified C4 payment

**Status:** revision 2 for confirmation. Opus is acting lead for Astra, 24 December 2026. It folds in the read-only reviews by the Co-Engineer (`20261224-C5B-0-COENG-REVIEW.md`, B1–B7 and addendum) and Sonnet (`20261224-C5B-0-SONNET-REVIEW.md`). Code starts after this contract is merged.

**Base:** main `3bcf937` (C4-0 #127 and #126; C5 #120–#122; MQ-203b dispatch proof).

**Roadmap:** [COMMERCIAL_PILOT.md](../roadmap/COMMERCIAL_PILOT.md) C5, "dispatch after verified C4 payment", and C5-MAPPING ("Dispatch (C5b) waits for verified C4 payment and O6"). O6 permits local synthetic work only, which is all this stage does.

## What this stage proves

In a combined disposable profile, MQ-203b's simulated supplier dispatch sends a request for a proof-channel order **only** when its C4-0 simulator payment is fully captured and not refunded. Pending, authorized-only, failed, cancelled and refunded orders never produce a supplier send. With the combined flag off, every existing proof behaves exactly as on main. Everything is synthetic and disposable. No provider, money, email or deployment is involved.

## Not in scope

- A real supplier, a real payment provider, notifications, and the public storefront.
- Reversing an accepted dispatch after a later refund or cancellation. That needs an owner decision on supplier cancellation.
- The C5a exception and review checks in dispatch. They are not in the dispatch path today; dispatch keeps "the MQ-203 eligibility checks" (mapping link, freshness).
- Changes to flag-off behaviour.

## Decisions

**D1 · One profile resolver, and every database guard.**
- New dependency-free helper `apps/backend/src/modules/proof-profile.ts`:
  - `allowedDatabases(base, env)` returns `[base]`, plus `mq_c5b` only when `MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF=yes`.
  - An async `proofProfile(container)` returns `combined` only when **all** of these hold: the flag; the connected database is `mq_c5b`; the C4 marker `merqloom.c4_payment=enabled`; and the new marker `merqloom.c5b_dispatch=enabled`, both database-level (setrole 0). Otherwise it returns `default`.
- Every site that pins a database name uses `allowedDatabases`:
  - `medusa-config.ts` (C4 flag);
  - the C4 migration guard (a merged-file edit; the PR must say so);
  - `payment-proof/gate.ts` (`c4ProofDatabase` and the `MARKER_SQL` parameters, which compare against the allowlist, never a bare `current_database()`);
  - `supplier/routing-proof-target.ts` (`requireProofDatabase`);
  - `supplier/proof-ownership.ts`;
  - `api/admin/supplier/requests.ts`;
  - `scripts/mq203a-routing-fixture.ts` (only if the combined fixture uses it).
- Each site gets a literal flag-off unit test showing that `mq_c5b` is refused without the flag. The flag also needs every existing MQ-203 and C4 flag. Neither database name alone, nor any single flag or marker, enables `combined`.

**D2 · Gate for a payment** (combined profile only). Dispatch for an order proceeds only when **all** of these hold:
- the payment session is `pp_mq-sim_mq-sim`;
- the C4-0 derived state is `verified`;
- `partiallyRefunded` is false and the state is not `refunded` or `cancelled`;
- **the captured total is at least the session amount.**

Pending and failed refunds don't count (C4-0 A5), so they still dispatch, which is intended. The state is read through the C4-0 read functions (`payment-proof/read.ts`), not a copy. In the combined profile, an order paid through any other provider is `PAYMENT_NOT_VERIFIED`. This is an acting-lead choice that Xyrel may override: dispatch requires capture, not only authorization.

**D3 · Checkout and completion** (`proof-checkout.ts`, combined profile only).
- The shape predicates take the profile as an argument. `default` runs today's code and rejections unchanged, proven by a golden table test per predicate and the unchanged MQ-203 suite.
- In `combined`:
  - `matchesCartPayment` accepts the mq-sim session.
  - `readyOrder` and `requireAuthorizedOrder` accept an order with no payment row and a session in `pending_authorization`, on first completion and on replay.
  - `verifiedOrderState` accepts captured and refunded captured payments, so an acknowledged request never conflicts.
  - An unpaid completion must not leave a checkout owner row or operation fence that blocks later dispatch for the supplier.
- **Buyer completion only.** A proof-channel order is created only by `completeSupplierProofCart`. The ownership hook is unchanged, so a webhook-driven completion stays refused.
  - An event before completion gives no order and no request.
  - If the buyer then completes against the already captured session, the order is created paid and dispatch proceeds. That is intended: the buyer owns the checkout and the payment is verified.
  - The recovery script fails closed for captured orders. That is documented as a limit.

**D4 · No request before the payment gate.**
- A precheck sits outside `withProofOwnership` (so it doesn't take the supplier-wide lock for waiting orders). The worker returns `waiting`, a new outcome, and creates no request row. The check runs again inside `allocate`.
- Triggers:
  - `order.placed` (existing);
  - a new subscriber `subscribers/supplier-proof-payment-dispatch.ts` on `payment.captured` (`{id: payment id}`, from source; P-a confirms it), which resolves payment, collection and order;
  - reconciliation as the backstop.
- Reconciliation gets an SQL prefilter (a native capture exists for the order's session), so waiting orders don't consume the 24-row pages. "Within one tick" is dropped: it holds only for small sets.

**D5 · Recheck before the send.**
- The send path re-derives the D2 gate after the lease read and **before** `verifyAllocation`.
- If it fails, the request is stored as `failed` with `error_code = PAYMENT_NOT_VERIFIED`. No new status, no throw inside `send` (a throw would roll back and loop), and nothing is sent.
- The recheck is skipped once an acknowledgement is committed. `accept()` and the admin retry path never apply the payment gate: the request was sent.
- **Limit:** this is a check, not a lock. Refunds and cancellations don't take the supplier gate, so one can land between the recheck and the simulated send.

**D6 · Unchanged.** One request per allocation, the 45 s lease, 3 attempts, backoff, the acknowledgement journal, and reconciliation pagination. No new owner view; the C4-0 owner route already shows payment state.

**D7 · Combined fixture (runner only).**
- The demo bootstrap supplies the supplier topology: North supplier and location, `MQ-SUPPLIER-POUCH`.
- A runner-only fixture adds a USD price to the supplier variant and the shipping option, a region for `ph` priced in USD, and links `pp_mq-sim_mq-sim` to it. That is PH first, USD default.
- No bootstrap or production seed changes.
- Freshness and stock are set for the run (a large import quantity, `SUPPLIER_FRESHNESS_MS`), and the database is reset between sequence groups, so a leftover operation fence can't leak.

## Lanes and reserved paths (one writer each)

**C5b-0-S, Sonnet.** Test first: offline unit tests for the profile resolver, each guard flag-off, each predicate as a golden table, and the gate matrix come before code.
- New: `apps/backend/src/modules/proof-profile.ts`, `apps/backend/src/modules/supplier/proof-payment-gate.ts`, `apps/backend/src/subscribers/supplier-proof-payment-dispatch.ts`, `scripts/c5b-dispatch-api.test.mjs`, `docs/verification/C5B-0-DISPATCH-API.md`.
- Changed: `apps/backend/medusa-config.ts`; `apps/backend/src/modules/payment-proof/{gate,read}.ts`; the C4 migration guard line in `payment-proof/migrations/Migration20261224200000.ts`; `apps/backend/src/modules/supplier/{proof-checkout,proof-dispatch,proof-ownership,routing-proof-target}.ts`; `apps/backend/src/api/admin/supplier/requests.ts`; `scripts/mq203a-routing-fixture.ts` (only if needed).

**C5b-0-T, Co-Engineer.**
- Paths: `scripts/c5b-runner.mjs`, `scripts/c5b-dispatch-sequences.test.mjs`, `docs/verification/C5B-0-RUNNER.md`.
- Follows c4-runner: an internal network, tmpfs, labels, the shared heavy lock, strict red, and a leak check.
- It runs `c4-runner.mjs` as a separate command for the C4-0 regression, and the MQ-203 suite unchanged on `mq203a_proof` with the combined flag unset.
- It may hold dispatch with a disposable-database trigger and advisory lock at `claim` (as `interruptDispatch` does). Test only.

**Opus:** contract, review, runs, merge.

## Sequences (C5b-0-T)

1. **Completed, then captured:** no request until captured, then exactly one, acknowledged once.
2. **Completed with no event:** no request after three direct reconcile calls.
3. **Authorized only:** no request; after an operator capture, one.
4. **Partial capture below the session amount:** no request.
5. **Failed, then captured:** one request.
6. **Event before completion:** no order and no request. A later buyer completion creates the order and one request.
7. **Cancelled before capture:** no request, and later events are refused as in C4-0.
8. **Full refund, and partial refund, before allocation:** no request.
9. **Refund after allocation, before the send** (held at `claim`): `failed` with `PAYMENT_NOT_VERIFIED`, and zero rows in `supplier_proof_dispatch_attempt` for the request key.
10. **Refund between a transient failure and the retry:** `failed` with `PAYMENT_NOT_VERIFIED`.
11. **Refund after the acknowledgement, before `accept()`:** still accepted.
12. **Pending or failed refund rows:** dispatches, as intended.
13. **Another provider's order in the combined profile:** `PAYMENT_NOT_VERIFIED`.
14. **Duplicate and concurrent capture deliveries,** and the subscriber, `order.placed` and reconciliation together: one request.
15. **Fulfillment cancelled, then order cancelled (P-c):** observed and recorded, with no expectation claimed.
16. **Gate matrix:**
    - Combined flag off: MQ-203a/b and C4-0 unchanged.
    - Each flag or marker missing, one at a time: `default`, with no payment ledger read for dispatch.
    - A wrong database name fails closed.
17. **Leak check:** no key, signature or marker in any log.

## Prove items (observed, not assumed)

- **P-a:** `payment.captured` fires with `{id}` for the autocapture branch, captured-first, and an operator capture. Observe with an iteration-only probe.
- **P-b:** in the combined profile, a completion with no event gives the order, the `order_cart` row, `pending_authorization`, and the owner route reading `pending`.
- **P-c:** fulfillment cancel, then order cancel: `canceled_at`, fulfilled quantity, inventory and reservations.

## Acceptance

- Strict red baseline on main plus the new tests.
- The full runner run at the exact heads: gate matrix, api stage, sequences and leak check.
- All four CI checks on each PR.
- Merged with Xyrel's approval, as with C4-0.
