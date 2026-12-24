# C5b-0-S combined proof: payment-gated supplier dispatch (proof only)

Contract: `docs/handoffs/C5B-0-PAYMENT-DISPATCH.md` (revision 3, D1 to D7). Xyrel's decision on D2: **keep capture**. This file records what the code does, what the runner (C5b-0-T) must provide, what was checked offline and what was not run.

Status at the time of writing: I ran **offline checks only**. The stack results below were reported to me by Opus from the Co-Engineer's full-mode iteration run (C5b-0-T runner, branch head `44b65c0` merged with `7146fd6`); I did not observe them. They are **pending Opus's acceptance run** at the final head. Green CI or an iteration run alone is not acceptance.

## Fixes from the first sequence run (all three confirmed by the iteration run)

| Sequence | Observed shape | Fix |
| --- | --- | --- |
| 6, captured event before completion | The webhook-driven completion is refused by the hook. Medusa's compensation then **refunds the capture natively** (payment 1, capture 1, refund 1) and recreates the session. The later buyer completion passed the preflight, created an order, then failed `paymentConflict` and left a `checkout` fence that refused every later supplier checkout. | `preflightPaymentConflict` (combined only): the preflight refuses **before** `completeCartWorkflow` when the collection holds a payment other than the current session's, or a cancelled one. It throws inside the preflight's try block, which calls `settle()`. Result: a clean refusal, no order, no request, no lasting owner row. The native refund stays as Medusa leaves it. |
| 11, admin refund | After the refund `order.total` reads 0 while `cart.total` is 12, so `verifiedOrderState` refused in `accept()` and the acknowledged request stayed pending. | `proofOrderTotal` (combined and mq-sim only): the total check, the payment-amount comparison and the dispatch payload total use the cart total, which a refund does not change. The request digest therefore stays the same. `default` keeps `order.total`. |
| 10, retry after a refund | The unlocked precheck returned `waiting` before it saw the existing pending request, so the D5 recheck never ran. | `precheckOutcome(profile, gate, hasRequest)`: an existing request goes straight to claim and send. D5 then stores `failed` with `PAYMENT_NOT_VERIFIED` and inserts no attempt row. With no request, a failed gate is still `waiting`. |

Each fix has a unit test that failed before the code.

## The profile (D1)

`modules/proof-profile.ts` resolves one of three profiles per process.

| Profile | When | Effect |
| --- | --- | --- |
| `default` | `MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF` is not exactly `yes`, or the connected database is not `mq_c5b` | Behaviour as on main. No new query is made. |
| `combined` | The flag is `yes`, the connected database is `mq_c5b`, every existing MQ-203 and C4 flag is set, both database-level markers exist | Payment-gated dispatch, mq-sim checkout. |
| `refused` | The flag is `yes` and the database is `mq_c5b`, but a flag, a marker or the connection check is missing, or a query failed | Checkout and dispatch refuse **every** order (fail closed). |

`combined` needs: `MERQLOOM_C5B_PAYMENT_DISPATCH_PROOF=yes`, `MERQLOOM_C4_PAYMENT_PROOF=yes`, `MERQLOOM_MQ203A_DISPOSABLE=yes`, `MERQLOOM_SUPPLIER_ROUTING_PROOF=true`, `MERQLOOM_SUPPLIER_DISPATCH_PROOF=true`, `MQ203A_PROOF_DATABASE_URL` equal to `DATABASE_URL`, and the markers `merqloom.c4_payment=enabled` and `merqloom.c5b_dispatch=enabled` as database-level settings (`setrole = 0`) on `mq_c5b`. `MERQLOOM_SUPPLIER_MERCHANT_RETRY_PROOF` is optional. Only `combined` is cached; a refusal is asked again, so adding a marker takes effect without a restart.

Every `medusa exec` child must keep all of these flags and `MERQLOOM_C4_SIM_KEY_FILE`. A child without `MERQLOOM_C4_PAYMENT_PROOF=yes` disables the provider row.

## Database guards

Each guard compares against `allowedDatabases(base, env)`: its own name, plus `mq_c5b` only when the flag is exactly `yes`. None compares a bare name any more.

| File | Guard |
| --- | --- |
| `medusa-config.ts` | via `c4ProofDatabase` |
| `modules/payment-proof/gate.ts` | `c4ProofDatabase`, `c4MarkerQuery` (byte-identical SQL and params when the flag is off) |
| `modules/payment-proof/migrations/Migration20261224200000.ts` | **A merged file is edited.** Only the guard `addSql` changes, to `migrationGuardSql()`. Without the flag the SQL is the original text; the migration still raises unless the C4 marker is set. |
| `modules/supplier/routing-proof-target.ts` | `proofDatabaseNames`, `requireProofDatabase` |
| `modules/supplier/proof-ownership.ts` | gate database check |
| `api/admin/supplier/requests.ts` | proof database check |
| `scripts/mq203a-routing-fixture.ts` | connected-database assert |

**Migration timing (review N2).** The guard SQL of the C4 migration is built from the environment at migrate time, so `mq_c5b` is accepted only when `db:migrate` runs with the combined flag. Databases where the migration is already applied are unaffected: Medusa tracks it by name and does not run it again. The `requireProofDatabase` error text still names only `mq203a_proof` (review N1, optional, left as is; the tests match `/dedicated/`).

## Payment gate (D2)

`modules/supplier/proof-payment-gate.ts`. A request is allowed only when all of this holds, read through the C4-0 ledger (`payment-proof/ledger.ts`, `rules.ts`), not the admin route:

- the order has exactly one payment session and it is `pp_mq-sim_mq-sim`;
- the session amount is known, and the order is not cancelled;
- C4-0 derives `verified`, with no partial refund;
- the captured total is at least the session amount.

Anything else gives `PAYMENT_NOT_VERIFIED`. An order paid through another provider is never dispatched. Pending and failed refunds are not counted by the C4-0 facts, so such an order still dispatches (intended). A cancelled order with a captured payment stays out, because C4-0 derives `verified` for it and the order check keeps it out.

## Checkout (D3)

In `combined` only; `default` keeps the old predicates exactly (golden tables in the unit stage).

- `matchesCartPayment`: the mq-sim session is accepted next to `pp_system_default`, with the same currency and amount rules.
- Completion preflight: an mq-sim session that is not yet authorized (`pending` or `pending_authorization`) with no payment, or authorized or captured with its payment.
- `orderPaymentReady`: an unpaid mq-sim order is accepted (`not_paid` or `awaiting` collection), as are authorized and captured ones. The explicit `order.status === 'pending'` check stays.
- `paymentConflict`: a captured or refunded mq-sim payment is not a conflict, so an acknowledged request never turns into one.
- An unpaid completion reaches `settle()`, so it leaves **no owner row and no fence**.

A completion is also refused (no order) when the collection already holds a payment other than the session's own, for example after a webhook-first capture was refunded natively. Buyer completion only. The completion hook is unchanged and still requires checkout ownership. An event before completion gives no order and no request; a later buyer completion creates a paid order and dispatch proceeds. The recovery script fails closed for captured orders (documented limit).

## Dispatch (D4, D5)

- **Precheck** (`dispatchSupplierProofOrder`): outside any lock, `waiting` when the gate fails, `blocked` when it cannot be read, nothing created. `waiting` is a new return value only; no request status is added (the check constraint keeps `pending`, `accepted`, `failed`).
- **Allocate** repeats the check inside the owner transaction, before any request row. A failure there is also `waiting`.
- **Triggers:** `order.placed` (existing), `payment.captured` through `subscribers/supplier-proof-payment-dispatch.ts` (new, switched on only in the combined environment; it maps the payment id to its single order and does nothing otherwise), and reconcile as the backstop. In `combined`, reconcile adds an SQL prefilter (a native capture exists for the order's payment collection) so waiting orders do not use the 24-row pages.
- **Send recheck** (D5): after the lease read and **before** `verifyAllocation`. On a failed gate it stores `failed` with `error_code = 'PAYMENT_NOT_VERIFIED'`, clears the lease, inserts no attempt row and sends nothing. An unreadable gate throws a non-blocking `MedusaError`, so the request stays pending and the lease expires. It is skipped once a receipt is committed, and `accept()` and the admin retry path are never gated. It is a check, not a lock: a refund between the check and the receipt is not prevented.

## Fixture additions

- `MQ203A_FIXTURE_ACTION=profile` prints `{"profile":"combined"|"default"|"refused"}`.
- `MQ203B_EXPECT_STATE` on `dispatch` takes a comma list, for example `waiting,blocked`.

## Test file

`scripts/c5b-dispatch-api.test.mjs`, from `/workspace`:

```
node --test --test-concurrency=1 scripts/c5b-dispatch-api.test.mjs                      # unit stage, offline
C5B_STAGE=api C5B_CASE=<case> C5B_FIXTURE=<json> MQ203A_PROOF_ORIGIN=<origin> \
  node --test --test-concurrency=1 scripts/c5b-dispatch-api.test.mjs                    # stack stage, by the runner
```

Unit stage: 32 tests (30 at the red commit, plus two for the sequence 6 and 11 fixes; the sequence 10 case extends an existing test). Modules under test load per call inside each test, so a missing module fails by name. The `api` stage runs one `C5B_CASE` per boot: `combined`, `unmarked-c4`, `unmarked-c5b`, `no-c4-flag`, `no-routing-flag`, `no-dispatch-flag`, `no-disposable-flag`. The runner owns the boot, the reset and the seeding; the file only asserts. Fixture summary JSON: `{regionId, publishableKey, channelId, variantId, supplierId, shippingOptionName, providerId, otherProviderId, customerEmail, customerPassword}`.

`combined` cases: the profile action; an unpaid mq-sim order gets no request row and no owner row over three scan ticks; another provider's order gets no request row; a captured event after completion dispatches exactly once. Each refusal case: completion creates no order, no request, attempt or operation row appears, and the C4 owner route is inert or asks for authentication as appropriate.

## Checked offline

Pinned image `merqloom-dev-workspace:local`, Node 22.23.4 and pnpm 10.11.1, `--network none`, the worktree mounted read-only.

| Check | Result |
| --- | --- |
| C5b unit stage on main plus the test file (red) | 30 declared, 29 fail by name, 1 passes (the api load guard) |
| C5b unit stage at the final head | 32/32 |
| C4-0 unit stage (`scripts/payment-proof-api.test.mjs`) | 18/18 |
| `pnpm --dir apps/backend typecheck` | clean |
| `pnpm --dir apps/backend lint` | 0 errors, 5 warnings, none in new code |
| ESLint no-undef over `scripts/c5b-dispatch-api.test.mjs` | clean |

## Stack evidence (reported, not observed by me)

From the Co-Engineer's full-mode iteration run, relayed by Opus: lint, typecheck and build; unit 32/32; gate `combined` 5/5 and each of the six refusal cases 2/2; both boot refusals; sequences 17/17 (the three fixes above confirmed); MQ-203 7/7; leak check of 36 markers clean. **Pending Opus's acceptance run at the final head.**

## Not run by me

- Every stack stage, the strict-red run, the existing MQ-203 and C4-0 stack suites against the changed guards, and any migration run. Those belong to the runner.
- The real status of an unpaid mq-sim session after `completeCartWorkflow` is read from Medusa 2.23.0 source only. Both `pending` and `pending_authorization` are accepted until a stack run shows which one occurs.

## Limits and rollback

- A check at send time is not a lock. A refund after the check and before the receipt is not prevented.
- After a D5 failure the request is `failed`, but its allocated fulfillment stays and remains fenced; nothing here cancels it.
- A webhook-first capture is refunded natively by Medusa's compensation, and the buyer's completion is then refused. The refund is not undone and the order is not created.
- The recovery script fails closed for captured orders.
- Rollback: revert the PR. With the flag unset nothing in this change runs a new query, and the merged-file edit to the C4 migration guard produces the original SQL.
