# C5b-0-T: payment-before-dispatch runner and sequence suite

Scope: the disposable runner and sequence suite for [C5b-0 payment dispatch](../handoffs/C5B-0-PAYMENT-DISPATCH.md). The
implementation and its unit and api stages belong to C5b-0-S. Acceptance belongs to the combined run.

## Commands

Run from a clean worktree; the runner uses only `HEAD` and requires it to descend from `2b07bc8`.

| Command | What it runs | Evidence |
|---|---|---|
| `node scripts/c4-runner.mjs` | the C4-0 regression, run first; a separate command because it takes the same lock | acceptance |
| `node scripts/c5b-runner.mjs` | backend lint, typecheck and build, unit stage, gate cases, boot refusals, dispatch sequences, MQ-203 routing and dispatch suite, leak check | acceptance |
| `node scripts/c5b-runner.mjs --red` | the unit stage, offline, on a HEAD without the implementation; passes only if at least 30 tests ran and a named one failed | red baseline |
| `node scripts/c5b-runner.mjs --cases` | gate cases and boot refusals | iteration only |
| `node scripts/c5b-runner.mjs --sequences` | dispatch sequences | iteration only |
| `node scripts/c5b-runner.mjs --mq203` | the MQ-203 suite, unchanged, with the combined flag unset | iteration only |

## Data and resource boundaries

- One `--internal` Docker network with no published ports; tmpfs PostgreSQL, Redis, and a worker built from the Dockerfile
  `dependencies` stage with `git archive HEAD` copied in. Synthetic data only.
- Every container, network and image carries `merqloom.c5b=<run id>` and is removed at the end; cleanup is verified. The shared
  lock `.git/merqloom-handoffs/c5-heavy.lock` allows one heavy run at a time.
- Keys, passwords and secrets are random per run.
- Leak check: the simulator key, signatures, checkout secret, buyer password and `c5bmk_` event ids must not appear in the
  backend, migration or fixture logs.

## Combined fixture

Demo bootstrap (it seeds the supplier topology), then the MQ-203 routing fixture, then a fixture that **switches the region holding
`ph` from PHP to USD** in the disposable database (a country belongs to one region), adds USD prices beside the PHP ones and links
the simulator provider. Each gate case and sequence group starts from a freshly copied database.

## How the sequences work

- Sequences 8 and 10 need a capture that dispatches nothing. Medusa 2.23.0 still runs subscribers in `server` worker mode, so the
  contract's server-mode method does not work. The test instead inserts a synthetic `supplier_proof_operation` row, which the
  dispatch gate already respects, captures, waits and deletes the row. Disposable database only.
- That backend also runs the one-minute reconciliation job, which could send sequence 10's order after the row was deleted and
  before the test's own transient send, or retry it before the refund. Until sequence 10 ends, two triggers refuse a dispatch
  owner row and a claim from every database connection except the test's own worker (`PGAPPNAME=c5b-own-worker`).
- Sequences 9, 12 and 15 hold the worker at the claim with a database trigger and an advisory lock.
- Sequence 11 fails `accept()`'s write once with a database trigger.
- Sequence 12 inserts only the unfinished refund row: a real admin refund also lowers `order.total`.
- Sequence 6 has its own database group.
- Sequence 16 is the gate cases plus the regression commands; sequence 17 is the leak check.

## Observed behaviour (the contract's "prove" items)

Observed on Medusa 2.23.0 in this stack, iteration runs (P-a to P-c with the implementation at `3ab9dd6`, P-d at `7146fd6`).

| Item | Observed |
|---|---|
| P-a `payment.captured` | data is `{id}` (a `pay_` id) for a captured event on a completed order, a captured event after `authorized`, and an operator capture |
| P-b unpaid completion | order `pending`, `order_cart` linked, session `pending_authorization`, collection `awaiting`, no payment row; the owner route reads `pending` with no events |
| P-c fulfillment cancel, then order cancel | the fulfillment has `canceled_at` and fulfilled quantity 0; after the order cancel (200) reservations are gone and the level's reserved quantity is 0; the dispatch request stays `pending` with no attempt |
| P-d captured event before completion | the webhook completion is refused and Medusa refunds the capture (1 payment, 1 capture, 1 refund); no order from the event; the buyer's later completion is refused (400) before any order, leaves no fence, and the next checkout works |

## Limits

- The simulator is not a payment provider. Whether a real provider should auto-refund an early capture is an open C4 policy
  question for the owner; C5b-0 accepts Medusa's native compensation.
- Sequence 15 records what happens and claims no expectation.
- The probe for P-a used a temporary subscriber that is on no branch.
- Sequences 6, 10 and 11 failed at `3ab9dd6` and pass with the C5b-0-S fixes at `7146fd6`.
- Iteration run of the full mode on a scratch merge of `44b65c0` and `7146fd6`: unit 32/32, gate cases and both boot
  refusals, sequences 17/17, MQ-203 7/7, leak check of 36 markers, cleanup verified. Not acceptance evidence.

## Rollback

The runner, suite and this record are test-only files; reverting the commits removes them. No shared or retained resource is touched.
