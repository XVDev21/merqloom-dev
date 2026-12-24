# MQ-401-0 · Pre-staging engineering evidence

**Status:** DRAFT, revision 2. Opus is acting lead for Astra, 25 December 2026. Released by Xyrel: "yes start the follow-ups and MQ-401". Revision 2 folds in the read-only reviews by Sonnet (`20261225-MQ401-0-SONNET-REVIEW.md`, 3 blocking) and the Co-Engineer (`20261225-MQ401-0-COENG-REVIEW.md`, B1–B5). Work starts after both reviewers confirm and this contract is merged with Xyrel's approval.

**Base:** main `074ff1f` (C1–C6 accepted in isolation; main CI green).

**Source:** [TASKS.md MQ-401](../roadmap/TASKS.md#mq-401-predeployment-engineering-acceptance), [Engineering improvements](../roadmap/TASKS.md#engineering-improvements) and the [MQ-301 release disposition](../verification/MQ-301.md#release-disposition). MQ-401 closes at C7 on a staging environment. This first slice gathers every piece of evidence that can be produced **now, with no staging, no deployment, no hosted service and no cost**. It also names what must wait.

## What this slice proves

Each MQ-401 criterion gets one of four labels:
- **Evidenced now**, on disposable synthetic data;
- **Audited**, by a read-only review with file references;
- **Proposed**, with a budget or decision drafted for Xyrel or staging;
- **Waits for staging**, with the reason stated.

Nothing is claimed as closed. Closure is Astra's or the acting lead's decision at C7, on the staged image.

## Not in scope

- Staging, a hosting choice, ingress, TLS, public host, canonical URLs, sitemap and indexing. These need an approved deployment plan.
- Hosted k6 or any other hosted or paid service. Load runs wait for staging.
- Dependency upgrades or removals. CLAUDE.md says "No dependency edits". Advisories are reviewed and listed here; any manifest change needs its own approval.
- New middleware, such as a rate limiter, or caching changes. They are proposed here, and built later only on measured need.
- Real payment, email or supplier.

## Workstreams

| # | MQ-401 criterion | This slice | Label target |
| --- | --- | --- | --- |
| W1 | Code health and dependencies | Advisory source is Xyrel's decision (open): GitHub Dependabot alerts, which are disabled today (the alerts API returns 403 and the SBOM endpoint 404), or one approved `pnpm audit` run, which sends only public package names from the lockfile to the npm registry. Until decided, W1 records the gap and does not contact any registry. List the duplication and unused-dependency candidates with their risk. No manifest edits. | Audited (or gap recorded) |
| W2 | Body, rate and timeout limits | List every route's body limit. On a disposable stack, send an oversized body to each POST route and check for no side effect. The expected result is per route class (see [W2 classes](#w2-classes)); routes with no limit are recorded gaps, not failures. Check whether any request-rate limit exists today, and propose rate and timeout budgets per route class. Expected 429s belong to the ingress and wait for it. | Evidenced now (413 or recorded gap); Proposed (rate, timeout); Waits for staging (429 at the ingress) |
| W3 | Private, no-store and crawler policy | On a disposable stack, sweep every buyer, cart, checkout, account, order, merchant, Admin and internal route. Check that `Cache-Control` contains the `private` and `no-store` directives where required (Next emits `private, no-cache, no-store`; the public `shop-presentation` route sends `no-store` only, on purpose), and `noindex` (a meta tag or `X-Robots-Tag`) on private pages. Known today: cart, checkout, confirmation, order status and sign-in have no robots rule (MQ-301 and both reviews); they enter the table as recorded gaps. Check that no secret, session or identity value appears in a public response. List any gaps as defects. | Evidenced now |
| W4 | Representative performance | Re-run `scripts/mq301-checkout-baseline.mjs` read-only on main `074ff1f`, supplying its environment (database `merqloom_mq301`, `pg_stat_statements`, `MQ301_DISPOSABLE=yes`, loopback). If it fails on current main, copy it under `mq401-` rather than edit it. Run at the MQ-301 size (6 products, 7 variants) plus one generated catalog of 500 products. Counts from one flow are work counts, not latency. Run a new mobile lab (LCP, CLS, bytes) on the store, product, cart, order status and support pages. Propose route budgets. Decide nothing about caching yet. | Evidenced now (lab); Proposed (budgets); Waits for staging (field and k6) |
| W5 | Backup and restore | Populate a disposable database through the C6 journeys (profile B). Dump and restore by the [W5 procedure](#w5-procedure) into a fresh, isolated Postgres. Verify counts and checksums for every table listed from the catalogue, sequences, the database settings, and the D1 order state of every order. Record the restore time and the backup age at restore (not an RPO; an RPO needs a backup schedule, which belongs to staging). | Evidenced now (local); Waits for staging (the staged backup and RPO) |
| W6 | Recovery and migrations | Read-only: map the evidence for interrupted payment and supplier recovery from C4-0, C5b-0 and C6 against the C7 criteria. Check that migrations run from one runner in Compose and in the runners. List every C1–C6 migration with whether it can be reversed and whether an earlier image can still run on the newer schema. List any gaps, such as the "native fulfilment-link recovery" from the MQ-301 supplier pilot decision. Known inputs to confirm: the production Dockerfile runs no migrate step; the migration set depends on the proof profile; seven `down()` migrations throw. Add "what a restored copy must not do" (send supplier orders, run jobs before checks). | Audited |

## W2 classes

| Class | Routes | Expected for an oversized body |
| --- | --- | --- |
| Declared limit | internal buyer, merchant applicant and supplier routes with `sizeLimit` (`apps/backend/src/api/middlewares.ts:120-200`) | 413, no side effect |
| Framework default | payment webhook, `/auth/*`, native Store and Admin routes; merchant server actions (Next default, no `bodySizeLimit`) | Measure and record the accepted size and status. No assertion of 413. |
| No limit (gap) | Next route handlers for cart, checkout and buyer sign-in (`request.formData()` with no cap; none in `next.config.mjs`) | Record the accepted size as a defect with a follow-up. No app code changes here. |
| Separate | Admin file upload | Listed only; not sent. |

The commercial merchant-applicant routes return 404 outside their proof profile. The runner either boots that profile or marks those rows "not exercised".

## W5 procedure

1. Populate the source through the C6 journeys on database `mq_c5b` with the proof markers set.
2. Dump with `pg_dump` in custom format and restore with `pg_restore --create`, connecting first to the maintenance database `postgres` (which carries the database settings; `pg_dump` ignores `--create` in custom format) into a fresh Postgres, so the database name `mq_c5b` and its `merqloom.*` settings (`pg_db_role_setting`) come with it. Assert the settings after restore. A plain `merqloom` database is not a valid target.
3. Compare before any backend starts: list every table from the catalogue (not a fixed list), including the five fixture tables from `mq203a-routing-fixture.ts:28-82` (`supplier_proof_operation`, `_dispatch`, `_dispatch_attempt`, `_dispatch_cursor`, `_merchant_retry`); row counts, checksums and sequence values (order numbering must continue).
4. Then read D1 with no job or subscriber running. The restored `mq_c5b` cannot drop the dispatch flag (`medusa-config.ts:49-51`), which enables the one-minute reconcile job and the `order.placed` subscriber. `MEDUSA_WORKER_MODE=server` is not enough: Medusa 2.23.0 still runs subscribers in that mode (`C5B-0-RUNNER.md`). Prefer a `medusa exec` read. Take a checksum of the dispatch tables before and after, and assert it is unchanged. The pass compares D1 with the late flag off on both sides, because late and supplier_problem use the clock; a restored read with the flag on is recorded as information only.
5. Record that Redis (sessions, workflow and event state) is outside the dump.

## Runner exit rule

The runner exits 0 when observed behaviour equals a recorded expectation table in which every known gap is marked as a defect with its follow-up. A new gap, or a gap that disappears, fails the run, and the table is updated in a reviewed commit. The tables live in the test files (`mq401-limits.test.mjs`, `mq401-headers.test.mjs`); Sonnet reviews them against the audit, so the runner lane doesn't wait on the audit lane.

## Lanes and reserved paths (one writer each)

**MQ-401-S, Sonnet: audits (W1, W6), plus a W3 route list.**
- **New:** `docs/verification/MQ-401-0-AUDIT.md`.
- **Read-only:** source, manifests, migrations and Compose files.
- **W3 input:** for each route, the expected cache and robots rule, in the audit doc. Sonnet then reviews the runner's test tables against it.
- **If you find a defect:** don't fix it. Record its file:line and a proposed fix; fixes become later PRs.

**MQ-401-T, Co-Engineer: runner evidence (W2, W3, W4, W5).**
- **New:**
  - `scripts/mq401-runner.mjs`;
  - `scripts/mq401-limits.test.mjs`;
  - `scripts/mq401-headers.test.mjs`;
  - `scripts/mq401-restore.mjs`;
  - `scripts/mq401-perf.mjs` (catalog generator and counts);
  - `scripts/mq401-lab.js` (browser lab);
  - `docs/verification/MQ-401-0-RUNNER.md`;
  - `docs/verification/MQ-401-0-baselines.json` (raw figures).
- **Reused read-only:** the MQ-301 scripts and the C6 fixtures and runner. No workflow, manifest or lockfile changes.
- **Environment:** a disposable internal network, no published ports, the pinned Node 22.23.4 and pnpm 10.11.1, the c5-heavy lock, and cleanup of only its own resources.
- **Lab figures:** the laptop is not a performance reference (12 threads, 14 GiB, other projects' containers running and not to be stopped), so lab numbers are recorded with the machine and run conditions and used only for relative budgets.
- **Resources:** the C5b caps plus a second 768 MiB Postgres for the restore, under the heavy lock.

**Opus:** contract, reviews, a consolidated gap register in `docs/verification/MQ-401-0.md`, and merge.

## Review answers (revision 2)

- **Q1:** Dependabot alerts are disabled (403); no offline advisory source exists. Owner decision, see W1.
- **Q2:** answered in [W2 classes](#w2-classes).
- **Q3:** the five fixture tables, plus database settings outside a plain dump; Redis is outside the dump. See [W5 procedure](#w5-procedure).
- **Q4:** `mq301-checkout-baseline.mjs` is the only SQL and HTTP counter; reused read-only. See W4.

## Acceptance

- The audit doc and the runner record both exist. Every row in the workstream table carries its label and evidence.
- The runner exits 0 at its head under the [runner exit rule](#runner-exit-rule), with the leak check and verified cleanup.
- A consolidated gap register, with each defect assigned a follow-up.
- All four CI checks pass on each PR, and Xyrel approves the merge.

## Rollback

Documents and scripts only, with no app code. Revert the PRs.
