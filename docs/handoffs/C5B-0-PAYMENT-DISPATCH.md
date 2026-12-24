# C5b-0 · Dispatch waits for a verified C4 payment

**Status:** DRAFT. Opus is acting lead for Astra, 24 December 2026. Read-only reviews come first (Sonnet and Co-Engineer). Code starts after the review findings are folded into this contract and it is merged.

**Base:** main `3bcf937` (C4-0 #127 and #126; C5 #120–#122; MQ-203b dispatch proof).

**Roadmap:** [COMMERCIAL_PILOT.md](../roadmap/COMMERCIAL_PILOT.md) C5, "dispatch after verified C4 payment", and C5-MAPPING ("Dispatch (C5b) waits for verified C4 payment and O6"). O6 permits local synthetic work only, which is all this stage does.

## What this stage proves

The simulated supplier dispatch from MQ-203b sends a request for an order **only** when C4-0 derives `verified` for that order's payment. Pending, failed, cancelled and refunded orders never produce a supplier request. Everything is synthetic and disposable. No provider, money, email or deployment is involved.

## Not in scope

- A real supplier, a real payment provider, notifications, and the public storefront.
- Reversing a dispatch that is already accepted after a later refund or cancellation. Stopping a send that has not gone out yet **is** in scope, see D4. Reversal is a later C5b stage that needs an owner decision on supplier cancellation.
- Changes to the default, flag-off behaviour of either proof.

## Decisions

**D1 · Combined profile.**
- Today MQ-203 requires the database `/mq203a_proof` and C4-0 requires `/mq_c4`, so the two proofs cannot run together.
- Add one combined profile: database `/mq_c5b`, with the flag `MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF=yes` **plus** every existing flag of both proofs.
- Each gate accepts `/mq_c5b` only when the combined flag is set. Otherwise it is unchanged.
- The C4 marker check reads the current database name instead of the fixed `mq_c4`, and the marker itself stays `merqloom.c4_payment=enabled`.
- A new marker `merqloom.c5b_dispatch=enabled` is required on `/mq_c5b` before dispatch reads payment state.
- Without the combined flag, both gates behave exactly as on main. That is proven by unchanged gate tests.

**D2 · Gate for a payment.**
- Dispatch for an order proceeds only when the C4-0 derived state is `verified`, `partiallyRefunded` is false, and the payment session is the C4-0 simulator's.
- The state is read through the existing C4-0 ledger read functions, not a copy.
- An order paid through any other provider in the combined profile is blocked with `PAYMENT_NOT_VERIFIED`.

**D3 · No request before verification.**
- `allocate` must not create a dispatch request row for an order that isn't verified. The worker returns `waiting`, a new outcome that is neither `blocked` nor `failed`.
- `order.placed` usually fires before the payment is captured. Reconciliation already scans orders with no request, so it picks the order up once verified, within one tick.
- Optional: also trigger on the C4 capture through a subscriber on Medusa's native payment-captured event. The reviewers should confirm which event and its payload.

**D4 · Recheck under the lease.**
- The send transaction re-derives the payment state under the request lease, immediately before the simulated send.
- If the order became cancelled or refunded after allocation, the request becomes `blocked` with `PAYMENT_NOT_VERIFIED`, nothing is sent, and the native fulfillment from allocation is left fenced for inspection (as in MQ-203b).
- Reviewers: confirm whether the allocation's native fulfillment can be cancelled natively here, or must stay fenced.

**D5 · Everything else is unchanged.**
- One request per allocation, the 45 s lease, 3 attempts, backoff, the acknowledgement journal, and reconciliation pagination are all unchanged.
- The C5 mapping, stock freshness and exception checks still apply, before the payment check.

**D6 · Owner view.**
- The C4-0 owner route already shows payment state, and nothing new is exposed.
- An optional read-only field on the existing supplier request admin view shows a blocked reason of `PAYMENT_NOT_VERIFIED`. Only if the reviewers agree that it's needed.

## Lanes and reserved paths (one writer each)

**C5b-0-S, Sonnet.**
- Paths: `apps/backend/src/modules/supplier/{proof-dispatch,routing-proof-target}.ts` and a new `proof-payment-gate.ts`; the `payment-proof/gate.ts` change for D1; a guarded migration only if the new marker needs one (it should not); a stack test `scripts/c5b-dispatch-api.test.mjs`; a doc `docs/verification/C5B-0-DISPATCH-API.md`.
- Test first. Offline unit tests for the gate matrix and the derive-to-dispatch rules come before any code.

**C5b-0-T, Co-Engineer.**
- Paths: `scripts/c5b-runner.mjs`, `scripts/c5b-dispatch-sequences.test.mjs`, `docs/verification/C5B-0-RUNNER.md`.
- The runner follows c4-runner: an internal network, tmpfs, labels, the shared heavy lock, strict red, and a leak check.

**Opus:** contract, review, runs, merge.

## Sequences to prove (C5b-0-T)

1. **Captured then completed:** one request, acknowledged once.
2. **Completed then captured:** no request until verified, then exactly one.
3. **Pending forever:** an order with no payment event has no request after 3 reconciliation ticks.
4. **Failed:** no request.
5. **Failed then captured:** one request.
6. **Cancelled before capture:** no request, and later events are refused as in C4-0.
7. **Authorized only:** no request until the operator captures, then one.
8. **Refunded before dispatch** (full and partial): no request.
9. **Verified, allocated, then cancelled before the send:** the request is `blocked` with `PAYMENT_NOT_VERIFIED`, and the mock supplier has nothing.
10. **Duplicate and concurrent capture deliveries:** still one request.
11. **Redelivery and reconciliation together:** one request.
12. **Gate matrix:**
    - Without the combined flag, both proofs behave as on main. Run the existing MQ-203a/b and C4-0 gate stages.
    - With the flag but no `c5b` marker, dispatch blocks every order and touches no payment ledger.
    - A wrong database name fails closed.
13. **Leak check:** no key, signature or marker in any log.

## Prove items (to be observed in the stack, not assumed)

- P-a: the native payment-captured event name, its payload, and whether it fires for the simulator's autocapture branch.
- P-b: whether an order from a completion with no event is `pending` with a completed cart. That is the C4-0 prove item, and reconciliation depends on it.
- P-c: whether the allocation's native fulfillment can be cancelled cleanly after a late cancellation (D4).

## Acceptance

- Strict red baseline on main plus the new tests.
- The full runner run at the exact heads: gate matrix, api stage and sequences.
- All four CI checks on each PR.
- Merged with Xyrel's approval, as with C4-0.
