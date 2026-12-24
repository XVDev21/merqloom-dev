# MQ-401-0 · Pre-staging engineering evidence

**Status:** DRAFT, revision 1. Opus is acting lead for Astra, 25 December 2026. Released by Xyrel: "yes start the follow-ups and MQ-401". Read-only reviews by Sonnet and the Co-Engineer come next. Work starts after their findings are folded in and this contract is merged with Xyrel's approval.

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
| W1 | Code health and dependencies | Review the dependency advisories through GitHub's read-only Dependabot alerts (`gh api`), if they're available for the repository. Otherwise record the gap. List the duplication and unused-dependency candidates with their risk. No manifest edits. | Audited |
| W2 | Body, rate and timeout limits | List every route's body limit (`api/middlewares.ts` and the Next routes). On a disposable stack, send an oversized body to each POST route and expect 413 with no side effect. Check whether any request-rate limit exists today, and propose rate and timeout budgets per route class. Expected 429s belong to the ingress and wait for it. | Evidenced now (413); Proposed (rate, timeout); Waits for staging (429 at the ingress) |
| W3 | Private, no-store and crawler policy | On a disposable stack, sweep every buyer, cart, checkout, account, order, merchant, Admin and internal route. Check `Cache-Control: private, no-store` where required, and `noindex` (a meta tag or `X-Robots-Tag`) on private pages. Check that no secret, session or identity value appears in a public response. List any gaps as defects. | Evidenced now |
| W4 | Representative performance | Re-run the MQ-301 checkout SQL and HTTP counts on main `074ff1f`, at the MQ-301 sizes plus one larger synthetic catalog. Run the mobile lab (LCP, CLS, bytes) on the store, product, cart, order status and support pages. Propose route budgets. Decide nothing about caching yet. | Evidenced now (lab); Proposed (budgets); Waits for staging (field and k6) |
| W5 | Backup and restore | Populate a disposable database through the C6 journeys (orders, payments, supplier requests, attempts, mappings, proof ledgers). Dump it and restore it into a fresh, isolated Postgres. Verify counts and checksums table by table, plus the D1 order state of every order. Record the restore time and the recovery point (time since the dump started) locally. | Evidenced now (local); Waits for staging (the staged backup) |
| W6 | Recovery and migrations | Read-only: map the evidence for interrupted payment and supplier recovery from C4-0, C5b-0 and C6 against the C7 criteria. Check that migrations run from one runner in Compose and in the runners. List every C1–C6 migration with whether it can be reversed and whether an earlier image can still run on the newer schema. List any gaps, such as the "native fulfilment-link recovery" from the MQ-301 supplier pilot decision. | Audited |

## Lanes and reserved paths (one writer each)

**MQ-401-S, Sonnet: audits (W1, W6), plus a W3 route list.**
- **New:** `docs/verification/MQ-401-0-AUDIT.md`.
- **Read-only:** source, manifests, migrations and Compose files.
- **W3 input:** for each route, the expected cache and robots rule, as a table the runner asserts. It goes in the audit doc.
- **If you find a defect:** don't fix it. Record its file:line and a proposed fix; fixes become later PRs.

**MQ-401-T, Co-Engineer: runner evidence (W2, W3, W4, W5).**
- **New:**
  - `scripts/mq401-runner.mjs`;
  - `scripts/mq401-limits.test.mjs`;
  - `scripts/mq401-headers.test.mjs`;
  - `scripts/mq401-restore.mjs`;
  - `docs/verification/MQ-401-0-RUNNER.md`.
- **Reused read-only:** the MQ-301 scripts and the C6 fixtures and runner. No workflow, manifest or lockfile changes.
- **Environment:** a disposable internal network, no published ports, the pinned Node 22.23.4 and pnpm 10.11.1, the c5-heavy lock, and cleanup of only its own resources.
- **Lab figures:** the laptop is not a performance reference, so lab numbers are recorded with the machine and run conditions and used only for relative budgets.

**Opus:** contract, reviews, a consolidated gap register in `docs/verification/MQ-401-0.md`, and merge.

## Open questions for the reviewers

- **Q1:** are GitHub Dependabot alerts enabled and readable with our token? If not, which offline advisory source can we use with no network? Running `pnpm audit` would contact the npm registry.
- **Q2:** which routes accept a body larger than their declared limit today, such as the Next server actions and the Medusa defaults?
- **Q3:** for W5, which tables are created by fixtures rather than migrations, so a restore must include them? (The MQ-203 fixture tables are one example.)
- **Q4:** does any existing runner already measure the HTTP and SQL counts on current main, so W4 can reuse it?

## Acceptance

- The audit doc and the runner record both exist. Every row in the workstream table carries its label and evidence.
- The runner exits 0 at its head, with the leak check and verified cleanup.
- A consolidated gap register, with each defect assigned a follow-up.
- All four CI checks pass on each PR, and Xyrel approves the merge.

## Rollback

Documents and scripts only, with no app code. Revert the PRs.
