# C2-PUB-S · Publication v1 producer verification

Opus, 21 December 2026. Contract [C2-PUBLICATION.md](../handoffs/C2-PUBLICATION.md) with the [shared examples](../handoffs/C2-PUBLICATION.json), merged in #101 at base `0a2253aa044a87db33b8f03b9d3c936b758f51fc`. START `20261221T0918Z-C2-PUB-START.md` and its 09:46 UTC run 2 addendum. Disposable, unpublished, synthetic data only. "Synthetic policy approval for testing only." Real business, privacy, delivery and return policies still require O5.

## What changed

| Path | Change |
| --- | --- |
| `apps/backend/src/modules/merchant-publication/index.ts` | Module with the snapshot and pointer models |
| `apps/backend/src/modules/merchant-publication/migrations/Migration20261222000100.ts` | Creates the snapshot and pointer tables only on `mq_c2_setup` with all three database-level markers (setrole 0). Snapshots are immutable through row triggers for update and delete and a statement trigger for truncate. `down` refuses |
| `apps/backend/src/modules/merchant-publication/publication.ts` | Gate, request parsing, text rules, readiness, policy fixture check, overview, detail, publish and restore, public read, byte bound |
| `apps/backend/src/api/merchant/applicant/publication/route.ts`, `[number]/route.ts` | GET/HEAD overview, POST publish or restore, GET/HEAD version detail |
| `apps/backend/src/api/store/shop-presentation/route.ts` | GET/HEAD public introduction for the publishable key's channel |
| `apps/backend/src/api/middlewares.ts` | Gates that send an empty 404 before authentication or any read; private headers on every status; 16 KiB body limit; fixed `{version:1, code}` error mapping |
| `apps/backend/medusa-config.ts` | Loads the module only with all three proof flags; refuses to start if publication is requested without the setup and presentation proofs, or on any other database or profile |
| `apps/backend/src/modules/merchant-applicant/activation.ts` | Generation access (`assigned_at::text`) and the revoke fence: every revoke upserts the scoped pointer with `withdrawn_at = coalesce(existing, now)` under the activation lock, once the pointer table exists |
| `apps/backend/src/modules/merchant-applicant/setup-view.ts`, `merchant-presentation/presentation.ts` | Exports only |
| `scripts/merchant-publication.test.mjs` | Pure checks of the examples and the built module; absent, closed, refuse, api and fence stages |
| `scripts/merchant-setup-integration.test.mjs` | Publication proxy faults and counters; `kit-pub-*` browser fixtures |
| `scripts/c2-integration-runner.mjs` | Base 0a2253a; C2-PUB reservations; `publish` backend profile; `publish`, `publish-retail` and `publish-off` storefront profiles; marker and migration steps; publication API stages; publication browser phases |

## Behaviour

- **Gate.** Every publication request first gets `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`; the public read gets `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. Unless all three flags are `yes` with the commercial profile on `mq_c2_setup` carrying all three database-level markers, the answer is an empty 404 before authentication or any read. The version detail has no write method.
- **Responses.** 401 `EXPIRED` for every unusable credential. 200 `waiting`, `unavailable` or `name-required` carries only version and status, with no detail and no write (403 `UNAVAILABLE`). Writes answer 200 `{version, action, number}`, 400 `INVALID_INPUT`, 404 `VERSION_NOT_FOUND`, 409 `REQUEST_REUSED`, `REVISION_CONFLICT` or `ALREADY_LIVE`, 413 `TOO_LARGE`, 422 `NOT_READY` with ordered blockers, and 503 `SERVICE_UNAVAILABLE`. Every body is checked against 16,384 bytes of ordinary `JSON.stringify` UTF-8 before it is sent.
- **Policy.** The proof-only fixture `merqloom.c2_policy_fixture=attested:<store_id>:<assigned_at_epoch_us>` is compared in SQL against the live binding. The value is read afresh from `pg_db_role_setting` for the connected database OID at setrole 0, with microseconds derived in PostgreSQL. Role-level, wrong-store, stale-generation, millisecond-rounded and malformed values are unverified.
- **Write.** One short transaction with `lock_timeout` 5 s and `statement_timeout` 20 s. Order: the activation `FOR UPDATE` with its generation, the pointer `FOR UPDATE` (withdrawn → 403), replay by request ID before staleness, revision checks, the draft `FOR SHARE`, readiness (a 422 writes nothing; restore requires only current policy), ALREADY_LIVE on equal four-field content, then insert the snapshot and advance the pointer. Before commit, policy and the qualifying catalog facts are reread: a new blocker rolls back as 422, any other change as 503. A final live-assignment check rolls back as 403.
- **Reads.** The overview reads draft, pointer, history (newest ten), live snapshot and policy in one read-only repeatable-read transaction, then the catalog. It rechecks generation, draft revision, pointer revision and withdrawal afterwards. Revocation wins. Any older authorized detail stays readable. The public read checks that the store's default channel is in the key's channels and rechecks the generation.
- **Revoke fence.** Revocation before a first publication inserts a withdrawn pointer with no live number. A repeat revoke, including from the native CLI without the publication proof, keeps the first stamp. A synthetic reopen of the same generation stays closed on every read, write and replay.

## Known limitations

- A revoke arriving while a publish holds the activation lock is timed with the revoke's activation statements on a second connection, because the native CLI boots for longer than the writer's 5 s lock timeout. The CLI then runs as the repeat revoke, and the application fence stamps the live pointer. The fence stage times the opposite order through the CLI: revoke queued before a first publish.
- Epoch microseconds from `extract(epoch from assigned_at)` are exact only from PostgreSQL 14 (numeric result). The proof uses PostgreSQL 16, and the api and fence stages assert at least 14.
- The public read resolves the store through the single activation slot (v1 has exactly one assignment per deployment). A design with several assignments would need an explicit store-to-assignment selection.
- A residual window remains between the final pre-commit recheck and the commit, as recorded in the contract.
- The policy fixture is synthetic and proof-only. There is no production attestation mechanism.

## Evidence

All runs used disposable containers on an internal network with no published ports, a fresh tmpfs `mq_c2_setup` database, synthetic `*@c2.example.test` identities and Node 22.23.4 with pnpm 10.11.1 from the repository's `dependencies` image. Each run took the shared heavy lock atomically, released it, and verified cleanup of its labelled containers, network and images.

| Run | Inputs | Result |
| --- | --- | --- |
| 1 (iteration) | harness a468d9f, `--focus publication`, no candidates | Prepare passed (lint, types, both builds, pure tests). Absent, closed ×4, migration refused then applied, and refuse all passed. The api stage failed 3 of 18 subtests from one test bug, fixed in 002b270. Exit 1 |
| 2 (iteration) | harness 002b270, app 1b640d0, browser b888b08, `--focus publication` | Absent, closed ×4, migration refused then applied, refuse, api 18/18, closed with 14 snapshots preserved, and fence all passed. Browser pub-gate passed; pub-ready raised two UI findings (Sonnet's fixes). Exit 1 |
| 3 (iteration) | harness 6874570, app 1b640d0, browser 1e4089d, `--focus publication` | API all passed. Browser phases pub-gate through pub-history passed (7 phases). pub-replay failed on a harness defect: the browser kept a stale merchant cookie after the mid-run reinstall. Fixed in a748cb4 by opening a new browser session. Exit 1 |
| 4 (iteration) | harness a748cb4, app 1b640d0, browser 1e4089d, `--focus publication` | API all passed. 14 of 15 browser phases passed. pub-revoke started after pub-expired had removed the session; fixed in 162408c (runner) and 580bc0d (spec). Exit 1 |
| **Full combined** | harness **162408c**, app **1b640d0** (Astra C2-PUB-I), browser **580bc0d** (Sonnet C2-PUB-U), no focus | **Exit 0; cleanup verified.** Prepare passed (lint, types, backend and storefront builds, publication, presentation, product and panel unit tests, Astra's read test). Setup HTTP suite (guard, on, off, revoke), C2-P API, P1 boundary and the publication API (absent, closed ×4, migration refused then applied, refuse, api 18/18 including the queued revoke, 14 snapshots preserved when disabled, fence) all passed. Browser: C2-I 8/8 (presentation off), C2-P 16/16, P1 23/23 and publication 15/15 (pub-gate, pub-ready, pub-selection, pub-availability, pub-restore, pub-restore-blocked, pub-history, pub-replay, pub-stale, pub-nojs, pub-matrix, pub-failures, pub-off, pub-expired, pub-revoke). Captures are private under the dated handoff directory (`c2-*-captures-e96d1932b31871a7`) |

Commits after 162408c change only this record. Rollback: disable `MERQLOOM_C2_PUBLICATION_PROOF` (every route returns an empty 404 and stored snapshots are preserved, as the closed stage proves). Revert the integration before the producer. The migration is proof-only and is never retained.

Reviews: Sonnet independently reviewed C2-PUB-S at a748cb4 (PASS, one gap and two notes) and confirmed the closure at 162408c (`20261221-C2PUB-sonnet.md`). Opus does not accept its own lane. Final acceptance rests with Astra, or with Xyrel.
