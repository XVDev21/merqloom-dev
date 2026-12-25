# MQ-401-3 · Migrate step, schema skew and the advisory check in CI

**Status:** DRAFT, revision 1. Opus is acting lead for Astra, 25 December 2026. Released by Xyrel: "I approve on the merge, afterwards delegate please", answering the proposal to start MQ-401-3 with these three tasks. Lanes start on this record; this file merges with Xyrel's approval. Every merge of the work needs Xyrel's approval.

**Base:** main after the MQ-401-2 records PR (#161). MQ-401-1 and MQ-401-2 accepted; one medium alert open (#49, residual).

**Source:** the [MQ-401-0 gap register](../verification/MQ-401-0.md) rows G-W6-1 and G-W6-4, and the MQ-401-2 advisory check (`scripts/mq401-2-advisories.mjs`), which no CI job runs yet.

## In scope

| Item | Work | Done when |
| --- | --- | --- |
| G-W6-1 | Add a one-shot migrate target to the `Dockerfile`, built from the same `build` stage as `backend-runtime`, which runs `medusa db:migrate` from the built server directory and exits. The existing targets do not change. No entrypoint auto-migrates: a deployment runs migrate once, then starts the backend. | On a disposable fresh database: migrate exits 0, a second run exits 0 and changes nothing (schema and migration tables are equal before and after), then `backend-runtime` starts on that database and `/health` answers 200. On a database already at head, migrate is a no-op. Recorded in a note with the exact commands. |
| G-W6-4 | One run of an **older** backend image against a **newer** schema. Old: the commit before the most recent migration-adding commit on main (find it with `git log --diff-filter=A` on the migrations paths; at the time of writing `53312c1`, C4-0 payment-proof module, so old = `53312c1^`). New: main. Migrate a fresh database with the new image, then start the old image on it. | The old backend starts and `/health` answers 200; an anonymous catalog read and an admin sign-in with synthetic credentials work, or each failure is recorded with its log. The note states what this proves (rollback of code without schema rollback) and what it does not. |
| Advisory check in CI | One step in `.github/workflows/foundation.yml` that runs `node scripts/mq401-2-advisories.mjs` (offline: lockfile against the pinned table) after the install step. | Foundation passes on the PR with the new step; the note states that the table is a snapshot (a guard against re-introducing known alerts, not a live feed; Dependabot stays the live source). |

## Not in scope

- Deployment, staging, registries, image pushes, any provider. Images stay local and are removed after each run.
- An automatic migrate on start, rollback of migrations, or a down-migration tool.
- G-W6-2 (fulfilment relink, waits for the supplier pilot decision) and G-W6-3 (worker topology, waits for staging).
- Changes to existing Dockerfile targets, application source, manifests or the lockfile.

## Lanes and reserved paths (one writer each)

**MQ-401-3-S, Sonnet: migrate target (G-W6-1).**
- `Dockerfile` (a new target only)
- `scripts/mq401-3-migrate.mjs` (disposable proof: own `mq401-3-` names, `--internal` network, label-scoped cleanup verified, the shared `c5-heavy.lock`)
- `docs/verification/MQ-401-3-MIGRATE.md`

**MQ-401-3-T, Co-Engineer: schema skew (G-W6-4) and the CI step.**
- `scripts/mq401-3-skew.mjs` (same disposable rules; builds both images from `git archive` of each commit, never from the preview)
- `.github/workflows/foundation.yml` (one added step)
- `docs/verification/MQ-401-3-SKEW.md`
- After S merges, also run the full C6 runner once on main to confirm the Dockerfile change did not move anything.

## Rules carried over

Disposable synthetic resources only, unique names, `--internal` networks, the shared `c5-heavy.lock`. No retained services, published ports, provider changes, secrets or costs. Never touch the preview at `/home/vonspc/merqloom-dev` or its stack. Do not run the full test suite on the owner host. Never claim an unexecuted check. Both Foundation and Compose on push and PR must pass at the reviewed head. Opus reviews; Xyrel approves every merge. No Claude sign-off on PRs or commits (Xyrel, 25 December 2026).

## Rollback

Revert each PR. S's revert removes the new target; T's revert removes the CI step. Neither changes a running system.
