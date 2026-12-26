# CI-T · every offline test in Foundation

Base: main `ce89162`. Foundation now runs `node scripts/ci-offline-tests.mjs` after the production build and before any app service starts.

## Coverage card

| | Before | After |
|---|---|---|
| Test files Foundation runs | 16 (15 in `pnpm test`, 1 in `test:supplier-routing`) | 52 (the same 16, plus 36) |
| Test files nothing in CI ran | 43 | 8, each with a reason |
| Tests in the new step | none | 391 pass, 0 fail, 35 skipped |

The 59 files on the base plus this task's own make 60.

## How a file is chosen

- Every `scripts/*.test.mjs` runs unless a root script already runs it (no second run) or it is excluded below. A new file runs without being listed.
- An entry for a file that no longer exists, or that a root script also runs, fails the step.
- `merchant-google-api.test.mjs` runs with `MG_API_STAGE=pure`, its offline stage; without it the file checks nothing.
- A file in which nothing ran fails (Node itself exits 0 and counts such a file as one pass), and a named test (the two `mq401` files) must pass, so a renamed test cannot pass silently.
- Each file runs alone with only `PATH`, `HOME`, `CI` and the simulation and telemetry settings. No database address or proof switch reaches a test, so database parts skip and nothing writes to the job's PostgreSQL or Redis.
- `--list` prints the choice without running anything.

## Excluded

| File | Reason |
|---|---|
| `c1-bootstrap.test.mjs` | needs a disposable backend and PostgreSQL |
| `c1-ownership.test.mjs` | needs a disposable PostgreSQL and the synthetic buyer issuer |
| `c1-receipt.test.mjs` | needs a disposable backend, PostgreSQL and Redis, and starts the storefront |
| `c5b-dispatch-sequences.test.mjs` | declares no test outside the C5b runner's groups |
| `c6-faults.test.mjs` | declares no test outside the C6 runner's worker |
| `c6-journeys.test.mjs` | runs only inside the C6 runner's worker |
| `dx-o-orders.api.test.mjs` | needs the live stack of `dx-a-runner.mjs --orders` |
| `ux003-catalog.test.mjs` | writes a catalog to a real PostgreSQL |

`mq401-headers.test.mjs` and `mq401-limits.test.mjs` need a stack except for one test each, which checks that every route in the source has a row. Only that test runs here.

## Skipped tests

They skip themselves for want of a database or stack; the step prints the count per file.

| File | Skipped |
|---|---|
| `merchant-google-flow.test.mjs` | 13 (all) |
| `merchant-publication.test.mjs` | 5 |
| `payment-proof-sequences.test.mjs` | 5 (all) |
| `merchant-presentation.test.mjs` | 4 |
| `merchant-quote-api.test.mjs` | 4 |
| `merchant-setup-view.test.mjs` | 2 |
| `c1-transfer-audit.test.mjs` | 1 |
| `merchant-setup-integration.test.mjs` | 1 |

## Checks

Node 22.23.4 in a disposable container with no network, after both production builds, with a synthetic `apps/storefront/.env.local`:

- Each of the 59 base files run alone, to sort them.
- `ci-offline-tests.test.mjs` failed first (no runner), then passed 6 of 6. The nothing-ran case added after review failed first too; 8 of 8 pass. Before the stage test was added, that check also flagged `c5b-dispatch-sequences` and `merchant-google-api`, which had been counting one pass each while running nothing.
- `node scripts/ci-offline-tests.mjs`: exit 0 with the counts above.
- A planted failing test file, a planted empty file and a renamed `mq401` test: each made the step exit 1.

`merchant-publication-read` and `merchant-google-panel`, red on main at `180a934` without CI noticing, pass on this base.

## Limits and rollback

- A new test that needs a stack must either skip itself without one or be added to the exclusions, or Foundation goes red.
- Some files need the build output, so the step stays after `pnpm build`.
- Rollback: revert the pull request.
