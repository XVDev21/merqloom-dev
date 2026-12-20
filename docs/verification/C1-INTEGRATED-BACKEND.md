# C1-G-S · Integrated backend gate

Release: C1 combined gate v1 (Astra, 20 December 2026 07:31 UTC). Writer: Claude Opus. Revision under test: main `bf852c3a7721cefc8ba57df38a558f4afccb3856`, which includes #78, #79 and #80. This is disposable C1 acceptance evidence only, not a commercial sign-off. Rollback: withhold or revert this document.

## Question

On the exact common base, do these all hold together?

- Commercial PH USD provisioning and its repeat.
- PHP demo upgrade.
- Native receipt and account regressions.
- Merchant role isolation and revocation.
- The buyer ownership matrix, including restart.

## Environment

- One heavy slot, namespace `c1gate-opus`, run before Sonnet's `c1gate-sonnet`. It used the labelled dependency image `merqloom-c1-matrix-deps:08274cd3c694abde` (Node 22.23.4, pnpm 10.11.1).
- Internal Docker networks only. No published ports. PostgreSQL 16 on tmpfs and an isolated Redis 7. All secrets were generated for the run and discarded at teardown.
- Source was copied into the container with `git archive` from the revision. The only change to the archive was `admin: { disable: true }` in `apps/backend/medusa-config.ts` (as in C1-BOOTSTRAP and C1-ACCOUNT-USD).
- Each test still applies its own database-name and database-setting guards.
- Teardown removed only resources carrying this namespace's label. Every stack ended with 0 containers and 0 networks.

## Results

| Area | How | Result |
| --- | --- | --- |
| Native receipt and account USD | `node --test scripts/c1-receipt.test.mjs` on the receipts stack (`mq_c1_s1b_usd` with its marker, commercial migration, `c1-receipt-test.ts` fixture, production `next build`/`next start`). | 5/5 pass. Covers the currency rule matrix, PH region rule, occupied endpoint refusal, simulation receipt under response loss and currency mismatch, and account mode USD without checkout writes. |
| Receipt privacy, expiry and entry render | `node --test scripts/c1-receipt-privacy.test.mjs scripts/c1-buyer-ownership.test.mjs` in the same container. | 5/5 pass. The first attempt failed only because the archive left out `docs/handoffs/c1-entry.json`, which the render test reads. It passed once that file was added. |
| Commercial provisioning | Fresh `mq_c1_s1a_green` with the `merqloom.c1_disposable` marker. `MERQLOOM_BOOTSTRAP_PROFILE=commercial`, then preflight, `medusa db:migrate`, then preflight verify. | Clean topology: 1 region (USD), 0 products, orders, customers, users, shipping options and suppliers. |
| Restart and repeat | A second `db:migrate --skip-scripts`, then preflight verify. Then `medusa exec ./src/scripts/c1-bootstrap-test.ts prices`, which provisions twice and checks stable identities. | Region, store, channel and key identities were unchanged across the restart migration and both provisioning runs. |
| Native USD pricing | `MERQLOOM_C1_ORIGIN=http://127.0.0.1:9000 node --test scripts/c1-bootstrap.test.mjs` against `medusa start`. | 1/1 pass. |
| Profile mismatch | Preflight on the commercial database with the profile unset, and with an unknown profile. | Both refused with exit 1 (`C1_BOOTSTRAP_REJECTED`). Commercial verify exits 0. |
| Interrupted provisioning | Fresh `mq_c1_s1a_retry`. Commercial migration, then delete the single key/channel link, then the `partial` entry, then preflight verify. | Exactly one link restored. Verify passes. |
| PHP demo upgrade and restart | Fresh `mq_c1_gate_demo` with no profile: migration, then two synthetic PHP orders through the native Store API with a disposable completion proof. Snapshot, stop, migrate again, verify, restart, snapshot again. Then preflight with the commercial profile. | Both orders in PHP with their cart links. Prices, stock and reservations, and region currencies were identical before and after. The commercial profile on the demo database was refused with exit 1. |
| Buyer ownership matrix | `node scripts/c1-transfer-matrix-runner.mjs --namespace c1gate-opus` on a local, unpushed harness overlay of `bf852c3` (see Limits). | `C1_MATRIX_RESULT PASS passed=26 expected=26 failed=0 cleanup=verified seconds=167`. |
| Binding suite with one backend | Same run, before the matrix: `node --test scripts/c1-ownership.test.mjs` against one `medusa start`. | The binding test (identity, replay, concurrency, recovery) passes. The interruption test is skipped by design without `C1_TRANSFER_INTERRUPTION=matrix`. |
| Post-matrix audit | `node scripts/c1-transfer-audit.mjs`, then `node --test scripts/c1-transfer-audit.test.mjs`, in the same run. | Audit is read-only on `c1_buyer_binding_fresh`; fixture tests 28/28 (details below). |
| Merchant role isolation and revocation, PHP demo storefront | Hosted Foundation and Compose push runs on exact `bf852c3` (50596724493 and 50596724486), both successful. I did not rerun these. | Foundation `pnpm test` reported 44/44 and the supplier routing step 7/7. That covers applicant-only access to the private activation draft, operator revocation, coexistence with buyer and invited operator identities, native Admin sign-in discovery, native PHP catalog prices and simulated checkout. Compose ran readiness and the simulated checkout smoke. |

### Post-matrix audit details

- **Intents:** 26 total; 11 completed, 14 unresolved, 1 claimed and still open, 0 open and expired, 0 both completed and unresolved.
- **Unresolved reasons:** revoked 9, native-transfer-failed 1, refresh-failed 1, owner-unconfirmed 2, terms-mismatch 1. The rest were 0.
- **Completed native owners:** all 11 match the bound customer. 0 missing carts or foreign owners.
- **Bindings:** completed 8 live and 3 revoked; open 1 live. No store mismatch or owner change. 0 intents out of scope.
- **Not determined, as designed:** original guest customer, browser disconnection, buyer contact data.

The single open claimed intent and the 17 attention signals are what the matrix scenarios are built to leave behind: it holds and kills workers and revokes buyers. This run does not show what they would look like on retained data.

## Commands

Commands run from the gate worktree. Disposable scripts lived outside Git (session scratch space), so this document is the only tracked record:

- Receipts stack: the same procedure as C1-ACCOUNT-USD (`c1p4-opus`), retargeted to namespace `c1gate-opus` and this worktree.
- Bootstrap stack: one container on the deps image, plus PostgreSQL and Redis. Databases `mq_c1_s1a_green`, `mq_c1_s1a_retry` (marker set) and `mq_c1_gate_demo` were created only after checking that no `mq_c1_%` database existed. Steps: `prep`, `green`, `retry`, `demo`, then teardown.
- Matrix: `node scripts/c1-transfer-matrix-runner.mjs --namespace c1gate-opus` from a detached worktree at `bf852c3` plus overlay commits `ff9044d` and `72354fa`, both local and unpushed. The worktree is removed after this record.

## Harness issues met during the run (not product failures)

- **Bootstrap stack:** the backend-stop helper missed processes because the container has no `ps`. Three of my backends were left listening, so the first demo order went to the commercial backend and was refused with "valid publishable key". After stopping them by PID and guarding start against a listening port, the demo step passed. The demo step's first rerun also had a wrong column (`order.total`) in my snapshot query; the clean run used `currency_code` and the cart link only.
- **Matrix overlay:** the first overlay version did not stop its normal-suite backend, so all 26 scenarios refused at "no other backend may serve the proof port" within 40 s. The fixed overlay stops that backend by process group and refuses to continue while the port answers. The next run gave 26/26.

## Limits and gaps

- **Matrix overlay:** changes only `scripts/c1-transfer-matrix-runner.mjs`, adding 18 lines inside its container step. It adds the normal binding suite with one backend before the matrix, and the audit plus audit fixtures after it, so all three share one disposable binding database. No application, migration or test file changed. The overlay is evidence tooling, not a proposed change.
- **Disposable proof only:** no tenant, provider, retained data, staging, deployment or real identity. Sign-in is synthetic where used; the buyer browser journeys are Sonnet's C1-G-T.
- **Run counts:** one run per area on this revision. The flaky-retry behaviour of the matrix was not sampled more than once.
- **Not repeated here:** the previous-revision binding upgrade path (C1-TRANSFER) and the supplier-proof flows.
- **Not rerun locally:** the merchant role and PHP demo storefront rows rest on the hosted runs on the exact revision.
- **Hosted CI:** runs none of the C1 stack tests above.

## Fast repeatable checks without CI changes

Each item says whether it can join hosted CI unchanged.

1. **Lightweight C1 checks** (currency rules, PH region rule, entry render, receipt privacy, audit fixtures) need only Node 22.23.4 and installed storefront dependencies. They take seconds and could run in any pinned container: `node --test scripts/c1-receipt-privacy.test.mjs scripts/c1-buyer-ownership.test.mjs`, the two non-stack tests in `scripts/c1-receipt.test.mjs`, and `C1_TRANSFER_AUDIT_FIXTURES=yes node --test scripts/c1-transfer-audit.test.mjs`. Adding them to hosted CI would need a CI change, which this gate does not make.
2. **Ownership matrix:** already a single command (`c1-transfer-matrix-runner.mjs`) with guarded cleanup, about 3 minutes warm. It needs Docker and is not suitable for hosted CI as is.
3. **Bootstrap and receipts stacks:** still procedures, not single commands. A tracked runner like the matrix runner would make them repeatable, about 10 minutes each with builds. That would be a new, separately released task.
