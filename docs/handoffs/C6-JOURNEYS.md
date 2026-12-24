# C6 · Two controlled journeys and incident recovery

**Status:** DRAFT. Opus is acting lead for Astra, 24 December 2026. Read-only reviews by Sonnet and the Co-Engineer come next. Code starts after the review findings are folded in and this contract is merged with Xyrel's approval.

**Base:** main `2905924` (C1–C5b-0 accepted in isolation; main CI green).

**Roadmap:** [COMMERCIAL_PILOT.md](../roadmap/COMMERCIAL_PILOT.md) C6, "Direct guest and signed-in supplier rehearsals on controlled data. Repeat with lost stock, duplicate payment event, worker restart, late tracking and missing acknowledgment." C6-S traces stock, payment, refund, recovery and order access; C6-T covers phone and desktop, keyboard, guest expiry and denial tests.

**Owner decisions folded in** (Xyrel, 24 December 2026, re-audit `20261224-REAUDIT-OPUS-SUMMARY.md`):
- keep Merqloom's own storefront;
- keep the signed-in cart;
- the product theme is **"keeps the promise a store makes to its buyer"**;
- fold re-audit defects 1–4 and the small integration items into C6.

## What this stage proves

For the first time, C1–C5b-0 run as **one system** in one disposable environment. Two journeys run end to end on synthetic data, then again under five faults. Each time they show the buyer and the merchant the **same facts in their own words**, with no duplicate charge, purchase or dispatch, and with recovery that needs no database repair.

Everything stays simulated and clearly labelled. There is no real provider, supplier, email, staging or deployment.

## Not in scope

- Real payment, refunds by a real provider, email or notifications (C4 P, M and H are still open), staging and go-live (C7).
- F1–F10 from the beyond-MVP plan. F5, F3 and F1 are planned for after the pilot.
- Self-service returns, automation, margin reporting and split fulfilment. COMMERCIAL_PILOT defers these until measured demand and separate approval.
- Guest checkout by default, a Shopify plug-in, multiple stores and billing (owner decisions, 24 December).
- Reversing a supplier dispatch that was already accepted.

## The two journeys

**J1 · Direct stock, guest cart carried to sign-in.**
1. A signed-out buyer finds a direct-stock product and selects a variant.
2. The buyer sees the price in USD and the availability, then adds it to the cart.
3. The buyer signs in. The cart is adopted with server proof and a confirmed native result (C1).
4. The buyer reviews the signed-in cart.
5. In the disposable profile only, the buyer completes a simulated direct order.
6. The operator fulfils it manually in native Admin.
7. The buyer's order page and the merchant's view agree at every step.

**J2 · Supplier stock, signed-in buyer, simulated payment.**
1. A signed-in buyer orders a mapped supplier product (C5a), paying with the C4-0 simulator.
2. Dispatch waits for full capture (C5b-0, Xyrel: keep capture).
3. The simulated supplier acknowledges, and the operator marks shipment and delivery in native Admin.
4. The buyer and merchant views agree at every step, including "Preparing with supplier".

**Faults, each repeated on J1 or J2 as it applies:**
- **F-a, lost stock:** stale or zero supplier stock, or direct stock gone before completion.
- **F-b, duplicate payment event:** a C4-0 replay and concurrent delivery.
- **F-c, worker restart:** mid-dispatch, using the C5b-0 checkpoints.
- **F-d, late tracking:** no shipment recorded by the expected time.
- **F-e, missing acknowledgement:** the simulated supplier never answers.

Each fault must end in a stated, visible state on both sides, with the original reference, no duplicate effect, and a safe next action named.

## Decisions

**D1 · One status vocabulary, two wordings.**
- A single server-side projection derives one **order state** from native facts: the Medusa order, the C4-0 derived payment state, the dispatch request, and native fulfilment.
- **Buyer and merchant views are both wordings of that one state.** Neither view derives its own.
- **First vocabulary (reviewers to confirm):**

| State | Buyer wording | Merchant wording |
| --- | --- | --- |
| awaiting payment | Waiting for payment | Waiting for capture |
| confirmed (direct) | Order confirmed | Ready to fulfil |
| preparing with supplier | Preparing with supplier | With supplier |
| supplier problem | We're checking your order | Problem: supplier not answering (or the reason) |
| shipped | On its way | Shipped |
| late | Taking longer than expected | Late: no shipment by the expected time |
| delivered | Delivered | Delivered |
| cancelled | Cancelled | Cancelled |
| refunded | Refunded | Refunded |

- Every state names one next step for its reader.
- No state uses colour alone.
- **Dates, not durations,** wherever a date is known. Where none is known, say so; never invent one.

**D2 · Re-audit defects 1–4 fixed.**
1. The buyer order page accepts USD orders as well as historical PHP ones (ADR-008).
2. The buyer status is payment-aware, so an order awaiting capture reads "Waiting for payment".
3. The merchant sees `PAYMENT_NOT_VERIFIED` as its plain reason, and an order waiting for capture appears with its wording.
4. The product page keeps simulation labelling: it either shows a simulation notice or stops stripping "Fictional". Reviewers choose; it must be clear wherever a buyer can land.

**D3 · Signed-out help.**
- A signed-out page shows support and returns information from the merchant's setup (C2 policy fields).
- If a policy is not verified (`POLICY_UNVERIFIED`), it says so plainly and shows no invented text. The content itself is Xyrel's business decision and is not written here.

**D4 · Late and missing.**
- "Late" and "supplier not answering" are derived on read from times already recorded: dispatch acknowledgement, fulfilment and delivery. No new carrier integration.
- The threshold is a disposable-profile setting labelled simulated, not a promise date. F1 Promise Date comes later.

**D5 · Order access.**
- Order reads stay scoped to the verified buyer (C1) and the bound owner (C4-0 and the supplier grant).
- A shared order link shows the limited view (re-audit privacy row).
- Guest access expires as C1 defines.
- Denial tests cover another buyer, another owner, a signed-out reader and an expired guest.

**D6 · Combined profile.**
- One disposable runner boots one backend with the C1, C2, C4-0, C5a and C5b-0 proof flags and markers together, on one database.
- Every existing gate stays fail-closed, and with the combined flags off, behaviour is unchanged.
- **Reviewers:** find any pair of proofs whose guards or fixtures cannot coexist, as B5 and B6 did in C5b-0.

## Lanes and reserved paths (one writer each; reviewers to confirm the exact files)

**C6-S, Sonnet: backend and storefront.**
- the order-state projection and both wordings (D1);
- the D2 fixes;
- the signed-out help page (D3);
- the late and missing derivation (D4);
- order-access scoping (D5);
- the guard changes needed for D6;
- an api stage covering every state and every denial.

Test first, as in C4-0 and C5b-0.

**C6-T, Co-Engineer: runner and browser rehearsals.**
- one combined runner;
- J1 and J2 end to end;
- each fault F-a to F-e;
- the browser checks the roadmap lists: phone 390 and desktop 1440, both themes, keyboard, visible focus, reduced motion, no-JS where supported, guest expiry and denial;
- a leak check;
- strict red;
- MQ-203, C4-0 and C5b-0 regressions, which stay green.

**Opus:** contract, review, runs, merge.

## Open questions for the reviewers

- **Q1:** does J1 end at the signed-in cart (the public-flow rule), with the simulated direct order only in the disposable profile, as in M1? Or does C6 need the simulated order at all?
- **Q2:** which existing proof flags conflict when combined (D6)?
- **Q3:** can the C4-0 simulator be used for J1's direct order, or does the direct path keep the system provider?
- **Q4:** where do late and missing thresholds live so they can't leak into a production profile?

## Acceptance

- Strict red baseline on main plus the new tests.
- The full combined runner at the exact heads: J1, J2, F-a to F-e, the browser matrix, the regressions, and the leak check.
- All four CI checks on each PR.
- Merged with Xyrel's approval.
