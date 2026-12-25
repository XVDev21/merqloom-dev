# MQ-401-3 · Older image on a newer schema, and the advisory check in CI

Lane MQ-401-3-T (gap G-W6-4). Contract: [MQ-401-3-RECOVERY.md](../handoffs/MQ-401-3-RECOVERY.md). Disposable synthetic data only.

## Run

```
node scripts/mq401-3-skew.mjs [new-commit]     # default new commit: origin/main
```

| Input | Value |
| --- | --- |
| Newest migration-adding commit (`git log --diff-filter=A` on the module migrations) | `53312c1`, C4-0 payment-proof module |
| Old image | `c98ca0a` (its parent), `backend-runtime` built from `git archive` |
| New image | `593bfa4` (main), the same way. Its only difference from `c27c068` is the MQ-401-3 contract file |
| Script | `ca66c02` |

Each case migrates a fresh database with the new image and creates a synthetic admin with it. Then, on the same database and environment, it starts the new backend (control), the old backend, and the new backend again. A second database migrated by the old image is the reference for what the new schema adds.

**The default configuration has no newer schema.** The one migration added by `53312c1` belongs to a module that loads only on database `mq_c4` with `MERQLOOM_C4_PAYMENT_PROOF=yes` and the database marker. With no proof flags, both images migrate to identical tables, columns and module migrations. The run therefore has two cases, and it fails if the payment-proof case shows no added tables.

## Result

Exit 0. Leak check: 7 markers in 12 logs, none found. Containers, network and images removed; cleanup verified.

| | Default configuration | Payment-proof configuration |
| --- | --- | --- |
| New schema adds | nothing | `payment_proof_event`, `payment_proof_refusal` (20 columns), one module migration |
| Old backend: `/health` | 200 | 200 |
| Old backend: anonymous `/store/products` (with the publishable key) | 200, 2 products | 200, 2 products |
| Old backend: admin sign-in, then `/admin/users/me` | 200, 200 | 200, 200 |
| Old backend: wrong password | 401 | 401 |
| Schema after the old backend ran | unchanged | unchanged |
| Payment provider rows | unchanged | **`pp_mq-sim_mq-sim` set to disabled** |

The same four checks passed on the new backend before and after the old one.

## Rollback hazard: the older release disables providers it does not load

**What changes.** At every startup the Medusa 2.23.0 payment module sets `is_enabled = false` on each `payment_provider` row that the running release does not load, and `true` on each one it does (`@medusajs/payment`, `dist/loaders/providers.js`). Rolling back past the release that added a provider therefore writes to the database, although no schema changes. Here the old backend disabled `pp_mq-sim_mq-sim`. It logs nothing that names this: every backend in the run, old and new, logged the same single coded `MEDUSA_WARNING`.

**Restored by the new release.** Yes. Starting the new backend again set `pp_mq-sim_mq-sim` back to enabled. No manual step is needed after a plain roll-forward.

**Operator step where releases overlap (reasoned from the loader, not run).** An older instance that starts or restarts while newer instances are serving would disable the provider under them until a newer instance restarts. After a rollback and roll-forward, stop every old instance first, then start the new release, and confirm:

```sql
select id, is_enabled from payment_provider order by id;
```

This slice records the hazard and changes nothing.

## What this proves, and what it does not

**Proves:** for this pair of commits, rolling the backend code back without rolling the schema back leaves a backend that starts, serves the catalog and signs an admin in, both on the default schema and with the two added payment-proof tables present.

**Does not prove:**

- Anything about data in the new tables. They were empty; no cart, order or payment was made.
- Writes by the old backend beyond startup and sign-in. Checkout, admin changes, jobs and subscribers were not exercised.
- What a region that offers `mq-sim` does while the provider is disabled. None was configured.
- The storefront or the Admin UI (`/app`). Only the backend ran.
- Mixed or rolling deployments. The backends ran one at a time.
- A schema change that alters or removes something old code reads. This one only adds tables.
- A framework upgrade. Both images use Medusa 2.23.0.
- Any later commit pair. Run it again when a migration is added.

## Advisory check in CI

`.github/workflows/foundation.yml` now runs `node scripts/mq401-2-advisories.mjs` after the install step. It is offline: the lockfile against the table pinned on 25 December 2026. It stops a known alert from coming back and learns nothing about later advisories; Dependabot stays the live source. The pinned residual (#49) passes. If the lockfile stops holding it, the step fails as a stale residual, so the table is updated with the fix.
