# C4-0-T: payment proof runner and sequence suite

Scope: the disposable runner and sequence suite for [C4-0 payment states](../handoffs/C4-0-PAYMENT-STATES.md) (A1 to A12).
The producer and its own stages belong to C4-0-S. Acceptance belongs to the combined run; nothing below is acceptance.

## Commands

Run from a clean worktree; the runner uses only `HEAD` and requires it to descend from `a34eea9`.

| Command | What it runs | Evidence |
|---|---|---|
| `node scripts/c4-runner.mjs` | lint, typecheck, build, gate stages, C4-0-S `unmarked`, `api`, `api-concurrency`, then the sequence suite on a fresh database | acceptance |
| `node scripts/c4-runner.mjs --red` | the C4-0-S `api` stage on a HEAD without the module; passes only if at least 6 tests ran, a named one failed and no file failed to load. Still read the log to confirm the failures are missing behaviour | red baseline |
| `node scripts/c4-runner.mjs --gates` | gate stages; records failed checks, continues, exits non-zero | iteration only |
| `node scripts/c4-runner.mjs --sequences` | the sequence suite alone, gate on | iteration only |
| `node scripts/c4-runner.mjs --iterate` | gate-on boot and the `api` stage | iteration only |

## Data and resource boundaries

- One `--internal` Docker network with no published ports; tmpfs PostgreSQL (`mq_c4`), Redis, and a worker built from the
  Dockerfile `dependencies` stage with `git archive HEAD` copied in. Synthetic data only.
- Every container, network and image carries `merqloom.c4=<run id>` and is removed at the end; cleanup is verified, and a failed
  Docker listing is an error. The shared lock `.git/merqloom-handoffs/c5-heavy.lock` allows one heavy run at a time.
- The simulator key is 32 random bytes per run, 0600 on tmpfs in the worker. Only its path is passed in the environment. The same
  holds for the owner file. Database, JWT, cookie and checkout secrets are random per run.
- Leak check: the key (hex and base64), the checkout secret, the signatures and event ids the sequence suite sends, and the
  `c4mk_` event ids of the C4-0-S stages must not appear in the backend, migration or fixture logs. Signatures sent by the C4-0-S
  stages are covered by that suite's own assertions, not by this log check.

## Gate stages

- Flag off: the simulator webhook answers the exact native 400; the owner routes are an empty private 404 before authentication.
- Flag on, no marker (A12): registered but inert. The webhook answers 200, no ledger table exists, nothing is authorized; then the
  database is reset so that pass leaves nothing behind.
- A system-default checkout is compared before and after the marked migration.
- The migration is refused without the marker (tables absent) and applies with it.

## Operating limits

- **Every Medusa boot against the gated database needs the flag and the key file**, including `medusa user --invite`, `db:migrate`
  and `medusa exec`. A boot without the flag marks the simulator's `payment_provider` row disabled; it stays disabled until a
  flagged boot. This was observed when the operator helper's invite disabled the provider of the running backend.
- Completion on `main` needs the signed checkout proof, so the runner sets a per-run `MERQLOOM_CHECKOUT_SECRET`.
- Processing is asynchronous. The sequence suite polls for up to 45 s per expectation.

## Observed behaviour (the contract's "prove" items)

| Item | Observed (Medusa 2.23.0, this stack) |
|---|---|
| `webhook_delay` set in the gated module options | not seen by the webhook route: the delay is 5000 ms |
| Retry of a throwing subscriber on the local event bus | none observed: one invocation in the probe window. Recovery is redelivery |
| Cart completion with no accepted event | answers `type: order` and creates an order with no payment row; the state reads `pending` |

The first two come from the C4-0-S access probe (iteration run, since removed); the third from the sequence suite.

## Rollback

Remove the flag or the marker: the provider is absent or inert and the owner routes answer 404. The runner and the suite are
test-only files; reverting the commits removes them. No shared or retained resource is touched.

## Results

Final run, 24 December 2026. Source: Opus's acceptance evidence comment on #126 and #127.

- **Full mode:** local `2e62ab4` = `b1cc2d6` + `f24f154`, base `a34eea9`, exit 0.
- **Stages:** gate stages pass; `unmarked` 1/1; `api` 7/7; `api-concurrency` 3/3.
- **Sequence suite:** 26 pass, 0 fail, 5 skipped (the gate tests of other stages).
- **Leak check:** 102 markers, none in any log.
- **Strict red:** local `c55e9d9`, valid, 7/7.
- **Cleanup:** verified.
