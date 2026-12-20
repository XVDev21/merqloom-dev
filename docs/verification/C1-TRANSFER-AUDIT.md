# C1-P3-A · Read-only audit of C1 guest-transfer intents

Base `8e55079f4e8ffe4835873f4850d9e72274a4db9e`. Author Claude Opus 5.5. Release C1-P3 v1 from Astra, 20 December 2026 06:05 UTC.

`scripts/c1-transfer-audit.mjs` is test-side detection for disposable C1 proof databases. It reads the C1 transfer tables and the native cart and customer rows they point to, then prints aggregate counts. It never repairs, retries, releases or changes ownership. It is not an operator tool.

## Owner decisions (Xyrel, 20 December 2026 06:07 UTC, recorded in the C1-P3 release)

These replace D1–D3 in the draft contract.

- **D1.** C1 detects and reports only. No retry, repair, release or ownership mutation.
- **D2.** A designated native Admin operator handles revoked access and ownership conflicts. No new access rights or Admin UI are granted.
- **D3.** Disposable test databases only. No pilot or retained access, even read-only, and no override.

Accordingly, the audit has no override flag, no repair mode and no path to a non-disposable database.

## Guards

Before any connection:
- It must run inside a container (`/.dockerenv`).
- `MERQLOOM_C1_BINDING_PROOF` and `MERQLOOM_C1_CART_TRANSFER_PROOF` must both be `yes`.
- `DATABASE_URL` must equal `MERQLOOM_C1_BINDING_DATABASE_URL`, using the `postgres:` scheme.
- The database name must be `c1_buyer_binding_fresh` or `c1_buyer_binding_upgrade`.
- No `PG*` environment variable may be set, because libpq-style variables such as `PGOPTIONS` or `PGHOST` act behind the URL.
- The URL query must be exactly `?sslmode=disable`, or empty. Any other, extra or duplicate option is refused, including `options=`, `host=` and limit overrides. Fragments and percent-encoded database names are refused. The URL must name a user and a port.
- The host must be a single-label internal service alias. Loopback, IP addresses and domain names are refused.
- A proof store id must be given to scope the audit.
- The `pg` driver is loaded only after all of these pass.

After connecting, and before any domain read:
- It opens a `repeatable read read only` transaction.
- `current_database()` must equal the validated name.
- `merqloom.c1_buyer_binding = enabled` must be stored on the database itself: a `pg_db_role_setting` row for this database with `setrole = 0`. `current_setting()` alone is not enough, because a client can set the same value for its session (Sonnet's cross-review reproduced that).
- `transaction_read_only` must be `on`.

Bounds: connection 5 s, statement 5 s, lock 1 s, idle-in-transaction 10 s. Everything runs as five aggregate queries, then the transaction is rolled back.

Output:
- One `C1_TRANSFER_AUDIT {json}` line, with counts only.
- Unknown reasons are counted as `other` and never printed.
- Driver errors are reduced to an SQLSTATE or a fixed message, because they can echo hosts or values.
- Exit codes: 0 report, 2 refused, 1 failed.

## Buckets

The audit scopes to intents of the proof store that are not soft-deleted. Intents outside that scope are only counted.

| Section | Buckets |
| --- | --- |
| `intents` | total, unresolved, completed, admitted_open, claimed_open, open_expired, completed_and_unresolved |
| `unresolvedByReason` | revoked, native-transfer-failed, refresh-failed, owner-unconfirmed, owner-unadmitted, owner-conflict, cart-changed, terms-mismatch, other |
| `completedNativeOwner` | matches_bound_customer, cart_missing, owner_none, owner_guest_account_original_unknown, owner_other_registered, owner_customer_unknown |
| `binding.completed` / `binding.open` | live_matching (same store, same customer, not revoked), missing, revoked, owner_changed, store_mismatch |

`attentionSignals` is the sum of the following. It is a count of signals, not of intents, because one intent can appear in more than one bucket:
- unresolved intents
- every unexpected completed owner
- missing, revoked or changed bindings on completed intents
- bindings from another store, on completed or open intents
- expired open claims
- completed-and-unresolved rows

Open claims with a revoked or changed binding are shown but not counted, because the service resolves those itself at admission.

What it cannot determine, and does not guess:
- **The original guest.** It is not persisted. A guest-account owner is reported as `owner_guest_account_original_unknown`, never as "reverted to the original guest".
- **Session disconnects.** Sessions live in Redis.
- **Identity by email or contact data.** It never reads email or contact data. Nothing is inferred from a missing binding either.

## Reproduce

The fixture tests run inside the disposable runner from PR #74 (head `78c5c785bac2ff008ae92fe0ff9e32a8bd370fb2`). The runner is overlaid as an untracked file in a throwaway detached worktree, so no runner change is committed:

```sh
H=$(git rev-parse HEAD); T=$(mktemp -d)/p3
git worktree add --detach "$T" "$H"
git show 78c5c785bac2ff008ae92fe0ff9e32a8bd370fb2:scripts/c1-transfer-matrix-runner.mjs > "$T/scripts/c1-transfer-matrix-runner.mjs"
# In that copy only, after the line running scripts/c1-ownership.test.mjs inside the `matrix)` case, insert:
#     node scripts/c1-transfer-audit.mjs | sed 's/^/# /'
#     set +e
#     C1_TRANSFER_AUDIT_FIXTURES=yes node --test --test-reporter=tap scripts/c1-transfer-audit.test.mjs > /tmp/audit.tap 2>&1
#     audit=$?
#     set -e
#     sed 's/^/# audit: /' /tmp/audit.tap
#     exit $audit
(cd "$T" && node scripts/c1-transfer-matrix-runner.mjs --namespace c1p3-opus)
rm "$T/scripts/c1-transfer-matrix-runner.mjs"; git worktree remove "$T"
```

The audit output is prefixed with `#`, so the runner's scenario count stays at 26. The validation tests also run without a database, and never connect: `node --test scripts/c1-transfer-audit.test.mjs`.

## Evidence, 20 December 2026

**Current, head `4a49b0b`** (test code `32fe1a5`). This run is after Astra's review correction and Sonnet's cross-review of `8f4e033`. The heavy run used namespace `c1p3-opus`, after Sonnet released the slot. The old fixture was not executed again.

| Check | Result |
| --- | --- |
| Validation without a database (host) | 3 pass, fixtures skipped. Refused cases: outside a container; each proof setting off; URLs differ; host, admin or similar database names; an encoded name; localhost, 127.0.0.1 and ::1; a domain name; `host=`, `options=` (including a marker in options), extra, duplicate, other-sslmode and empty options; limit overrides; a fragment; no user or port; a non-postgres scheme; `PGOPTIONS` and `PGHOST`; a missing or odd store id |
| Writer guard, inert | against wrong name, other proof name, missing marker, a string marker and no row: refused after exactly one read-only query, with no write statement. In the fixture test this guard runs in the parent before any domain read or setup, so a refusal fails the whole parent |
| Overlaid runner | `C1_MATRIX_RESULT PASS passed=26 expected=26 failed=0 cleanup=verified seconds=162` |
| Audit tests in the runner | 28 tests, 28 pass, 0 fail |
| Read-only proof | an insert in the audit transaction fails with SQLSTATE 25006 |
| Unmarked proof-named database | created only if absent; refused before domain reads. A client session that sets the marker reads `enabled` through `current_setting()` but `false` through the audit's database-level check |
| Collision | a second attempt is refused before `create`; a raw `create` fails with 42P04; the database oid is unchanged. Nothing is ever dropped: container disposal removes it |
| Name mismatch | a URL for one allowed database validated as the other is refused |
| Unchanged state | md5 of all intent, binding, cart and customer rows is equal before and after each audit |
| Clean controls | empty scope, completed-and-owned, open claim, admitted claim: `attentionSignals` 0 |
| Buckets | one synthetic store scope per case. Each of the 8 reasons plus an unlisted one; 5 unexpected-owner classes; 4 binding classes (store_mismatch, revoked, missing, owner_changed), completed and open; expired open claim; completed-and-unresolved. Every other bucket stayed zero |
| No identifiers | every report was checked against id, email and credential patterns |
| Cleanup | 0 containers and 0 networks with the `c1p3-opus` label; overlay worktree removed |

Post-matrix audit of the database the 26 scenarios leave behind (the same on both runs):
- 25 intents: 14 unresolved, 10 completed, 1 open claim.
- Unresolved reasons: revoked 9, native-transfer-failed 1, refresh-failed 1, owner-unconfirmed 2, terms-mismatch 1.
- All 10 completed carts are owned by the bound customer.
- 2 completed intents have a binding revoked after completion.
- No store mismatch.
- `attentionSignals` 16.

These are the states the matrix creates on purpose. The matrix never produces the C1-P1-R row-6 case (a completed intent whose native owner reverted), so that bucket was proven only by a synthetic fixture.

**Superseded, head `8f4e033`.** Matrix 26/26 and audit tests 24/24. Astra and Sonnet found these problems, all fixed above:
- the unmarked fixture could drop a pre-existing database
- the writer read before checking its target
- a client-supplied session marker was accepted
- URL options could override limits
- bindings were not checked by store

## Limits

- Synthetic fixtures insert minimal native `cart` and `customer` rows, not full Medusa objects.
- One heavy run per head, on one host.
- The parent abort is shown by the guard's inert test and its position in the code. A live wrong-target fixture run was not executed.
- Hosted CI does not run the fixture tests.
- The audit reads only the proof store scope.
- `open_expired` uses the database clock.
- Bucket queries cover the current schema. A new unresolved reason in the service appears as `other` until it is added to the allowlist.

Rollback: withhold or revert this PR. It changes no product, backend, migration, CI, package or runner file.
