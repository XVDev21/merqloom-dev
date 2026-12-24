# C6-T runner record

`scripts/c6-runner.mjs` proves the C6 journeys (`docs/handoffs/C6-JOURNEYS.md`) on a disposable Docker stack built from a
`git archive` of HEAD: an internal network, tmpfs PostgreSQL and Redis, one worker and one browser container sharing its network
namespace. No port is published. Every resource carries a unique label and is removed at the end. It takes the shared
`c5-heavy.lock`.

## Modes

| Command | What it runs | Evidence |
|---|---|---|
| `node scripts/c6-runner.mjs` | C4-0 and C5b-0 regressions (with MQ-203), lint, typecheck, build, API groups with fault screenshots, browser rehearsal, leak check | acceptance |
| `--red` | the API groups at a HEAD without C6-S | baseline |
| `--boot`, `--api [group]`, `--browser` | one part | iteration only |

## Profiles

| Profile | Database | Used for |
|---|---|---|
| C | demo template copy, plain simulation, PHP | J1a, support page, expired guest session |
| A | `c1_buyer_binding_fresh` with the binding marker, store and channel; synthetic issuer | J1b, lost direct stock |
| B | `mq_c5b` with the C4, C5b and C6 markers, MQ-203 fixture, C5b seed | J2, F-a to F-e, D1 states, D5 denials |

API groups, each on a fresh profile B: `journeys`, `states`, `stock`, `restart`, `late` (`MERQLOOM_C6_LATE_SECONDS=30`), `fail`
(`MERQLOOM_C6_FAIL_SUBMITS=3`), `off` (both settings with the C6 flag off).

## Gate

A group passes only if the TAP summary it wrote inside the worker shows no failure and at least one pass. The exec exit code is not
enough: one run returned success over two failing tests. Strict red is valid only if every group except `stock` fails with a
summary; lost supplier stock is already refused on the base. A suite that has not finished in 25 minutes fails its group.

The full mode also fails if any of the 15 D1 states has no screenshot. States the suites pass through but do not end on
(`confirmed`, `partly_shipped`, `partly_delivered`, `late`, `paid_sending`, `supplier_problem` from late sending, `retrying`)
are made again while their profile is still booted.

## What is simulated

- Sign-in: a synthetic issuer for the C1 account path, emailpass for the supplier buyer. No Auth0 tenant.
- Payment: the C4-0 simulator. J2's cart is made in the storefront; its payment session and completion go through the API.
- Supplier: the offline mock. Fulfilment and shipment are native Admin calls by the operator.
- Expiry: session keys are deleted in Redis; no clock is moved.
- Dispatch holds use the synthetic ownership row of the C5b-0 sequences; F-c uses a disposable database trigger.
- The direct-order states use a draft order owned by the synthetic buyer's customer account. It links the direct warehouse to
  the supplier channel through the Admin route while the order is made, and unlinks it again.

## Product facts found

- A supplier order cannot be partly shipped. Dispatch makes one fulfilment per line and Medusa's shipment step takes its
  quantities from the fulfilment, not the request. `partly_shipped` and `partly_delivered` are asserted on a direct order with
  two one-unit fulfilments.
- Medusa refuses to cancel an order that has a live fulfilment, so `cancelled` with a capture is reached before dispatch.
- `paid_sending` lasts only while dispatch cannot run: the reconciliation job sends the order within a minute of that ending.
- A held dispatch ownership row also refuses checkout completion (409), so the runner opens the order before holding it.
- The refused profile's D4 behaviour is covered by the C6-S unit test only; this runner covers the flag-off case.

## Run record

### Acceptance run

`node scripts/c6-runner.mjs`, exit 0. HEAD `81057de` is the C6-S head `77d0c59` (PR #133) plus this branch's runner commits,
cherry-picked in a throwaway checkout. The app code is that of `77d0c59`; the runner files are those of `644a5f4`. Base `8953210`.
`81057de` is a local commit and is not pushed.

| Part | Result |
|---|---|
| C4-0 regression | pass; leak check 102 markers, none in any log |
| C5b-0 regression with MQ-203 | pass; leak check 36 markers, none in any log |
| lint, typecheck, build | pass (lint: warnings only) |
| `journeys` | 9 passed, 0 failed |
| `states` | 9 passed, 0 failed |
| `stock` | 1 passed, 0 failed |
| `restart` | 1 passed, 0 failed |
| `late` | 2 passed, 0 failed |
| `fail` | 2 passed, 0 failed |
| `off` | 1 passed, 0 failed |
| C6 leak check | 57 markers, none in any log |
| cleanup | containers, network and images removed; verified |

After a signed failed event the native rows were: session `pending_authorization`, no payment row, `canceled_at` null. Both
sides read the failure from the simulator's derived status.

Captures: 104 PNGs in `merqloom-handoffs/c6-captures-be1f97a63aa627ec` (not committed): buyer and merchant at 390 and 1440 px
for each of the 15 D1 states; J1a at both widths and by keyboard, without JavaScript, with reduced motion and in both colour
preferences; the buyer status page once in each of those five passes; J1b, J2, the support page, lost stock, the D5 denials
and expiry.

### Red baseline

`--red` at `644a5f4` on `8953210`, exit 0: `journeys` 2 passed, 7 failed; `states` 0/9; `stock` 1/0; `restart` 0/1;
`late` 0/2; `fail` 0/2; `off` 0/1. Leak check 47 markers, none; cleanup verified.

### Earlier full runs on the same app code

1. Exit 1: the `late` screenshot step. The late-sending state had ended before its capture. Fixed in the runner.
2. Exit 1: the `states` screenshot step, the same cause for `paid_sending`. Fixed; missing D1 captures added.
3. Exit 1: C5b-0 regression, below. Run 4 is the acceptance run, at the same HEAD as run 3.

### Known flake, not from C6

C5b-0 sequence 10 (`scripts/c5b-dispatch-sequences.test.mjs:376`, "a refund between a transient failure and the retry stores
failed") failed in run 3 and passed in runs 1, 2 and 4. The assertion was `dispatch failed:` from the test's `run` helper, at
its first explicit dispatch after releasing the fence (line 380); the logged output was only `MEDUSA_WARNING` and
`MEDUSA_ERROR`, so the request's state at the failure was not recorded. Likely cause, not proven: that backend runs in shared
mode, so the one-minute `reconcile-supplier-proof-dispatch` job can send the order between the release and the test's own
dispatch. C6 does not change this file.
