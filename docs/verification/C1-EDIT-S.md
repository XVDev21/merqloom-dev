# C1-EDIT-1 · S lane (server logic) · proof-only owner quantity edits

Base `origin/main` e8d170641e9e36ed7099fe9e4d3669895b31f54f. Branch `feat/c1-edit-server`. Writer: Opus (S). Reviewers: Sonnet (U), Co-Engineer (Q), Astra.
Contract: Astra's C1-EDIT-1 START with dispositions v1, v1.1 and Addendum A; S revised D1–D6, Interface v2.1, expiry correction O5–O10.

## What changes

All of it is off unless `MERQLOOM_C1_OWNER_EDIT_PROOF=yes` sits on top of a valid binding and cart transfer proof. The protection set and the reserved key apply under the transfer proof alone. The default install is unchanged.

| Part | Path |
| --- | --- |
| Gated module, registered only with both proofs and the edit switch. Any other combination refuses to start. | `apps/backend/medusa-config.ts`, `apps/backend/src/modules/buyer-owner-edit/{index,service}.ts`, `models/{owner-edit-lease,cart-totals}.ts` |
| Proof-only schema: the lease, the cart totals generation, the fence trigger and the deferred commit check. Runs only on the marked disposable database (exact name, URL equality, the marker on the database itself). | `buyer-owner-edit/migrations/Migration20261229000100.ts` |
| Grant, resolver, totals recovery, hook admission, reconciliation | `apps/backend/src/modules/buyer-ownership/owner-edit.ts` |
| Protection set P (intent carts plus live C1 buyer carts); schema state; totals read; edit fields of a found lookup | `buyer-ownership/service.ts` |
| Internal routes (purposes `cart-edit`, `cart-outcome`, `cart-totals`) | `apps/backend/src/api/internal/buyer/cart/{edit,outcome,totals}/route.ts` |
| `RESERVED_FIELD` on three Store routes; GET backstop `409 CART_TOTALS_UNCONFIRMED`; fence refusal `409 CART_EDIT_REFUSED` | `apps/backend/src/api/middlewares.ts` |
| One validate handler per workflow: the grant skips the guard for its own cart only | `apps/backend/src/workflows/hooks/supplier-routing-proof.ts` |
| One-minute reconciliation of expired, unheld, unresolved leases | `apps/backend/src/jobs/c1-owner-edit-reconcile.ts` |
| Storefront view, edit, Check again, Update totals; typed 409; sign-out B | `apps/storefront/src/app/store/account/{ownership,cart-edit}.ts`, `store/session.ts`, `store/cart-native.ts` |

Lifecycle:
- **Transfer-only:** the module is absent, so there is no migration, schema, job or clearing.
- **Enabled:** `db:migrate` applies the module's migration in its schema phase. Medusa skips module loaders there, so the schema always installs. On a fresh or transfer-only target the migration is applied before anything loads the app, so the full command succeeds.
  - **Correction (Astra's supervised run, checked in pinned 2.25.1 `commands/db/migrate.js:123` and `db/run-scripts.js:81`):** after the schema phase, `db:migrate` runs `db:migrate:scripts` by default, and that loads the full app, loader included. It also runs `db:migrate:search`, which loads the full app too: Medusa registers its search module by default (`define-config.js` resolveModules), and this config doesn't disable it. On an incomplete schema (for example, a dropped fence) the full command and `db:migrate --skip-scripts` alone both exit 1 after the schema phase. Schema only is `db:migrate --skip-scripts --skip-links --skip-search`, which exits 0. Astra's supervised run 3 observed all three exits, plus the switch-off control (the full command exits 0 on the same incomplete schema). The same run observed the history row `Migration20261229000100` recorded exactly once through enable, repeat, disable and re-enable. An earlier version of this record said the refusal "never blocks `db:migrate`"; that holds for the schema phase only.
  - A started service refuses to run unless the schema is complete.
- **Disabled:** the module is unregistered. Tables, state and history stay.
- **Schema state** is absent, complete or incomplete. Complete means the history row, both tables with their columns, the fence enabled on `cart_line_item`, and the deferrable, initially deferred commit check enabled. An unreadable state counts as incomplete. Edits and the job need complete. The GET backstop applies to anything but absent.

## Evidence (executed)

All runs used the networkless dependency image `merqloom-c1-matrix-deps:35f12660730a3139`. Its `pnpm-lock.yaml` sha256 begins `b1ba554f7e303783`, the same as the worktree's. It has Node 22.23.4 and pnpm 10.11.1, a 2 GB memory cap, and synthetic data only.

| Check | Result |
| --- | --- |
| `apps/backend: tsc --noEmit` | exit 0 |
| `apps/storefront: tsc --noEmit` (main's `page.tsx`) | exit 0 |
| eslint, changed backend and storefront files | 0 errors, 0 warnings |
| `node --test scripts/c1-edit-server.test.mjs` | 18/18 at head; 0/18 on base e8d1706 (red) |
| Regressions: `f4-cart-lookup`, `auth-01`, `auth-02`, `c1-receipt-privacy`, `dx-o-orders`, `c1-buyer-ownership`, `f4-account` | 105/105 |
| Migration SQL on disposable PostgreSQL 16 (stand-in tables, `--network none`, tmpfs) | 39/39 |

The 39 SQL checks cover:
- **Gate:** a session override alone refuses, another database refuses even when marked, and the marked database migrates.
- **Fence:** an insert with the key is refused. A granted update applies once and strips the key, keeping a canary. A replay, another line, another quantity, a stale revision or an expired grant is refused. An id-less quantity change on an edited cart is refused. Refresh-like writes and never-edited carts pass.
- **Late commit:** after the grant expires, a late commit is refused by the deferred check and leaves nothing.
- **Resolver:** while a writer holds the lease it times out (unknown). Then it gives written after commit and no-write after rollback. A cancelled grant never applies.
- **Tombstones:** a tombstone resolves no-write, and a delayed insert of a tombstoned id inserts nothing. A tombstone against an uncommitted insert waits (unknown).
- **Clearing:** compare-and-clear stale versus current, with the generation retained.
- **Reconciliation:** a tick skips the held lease and resolves it on the next tick.
- **Schema state:** a disabled fence or a non-deferred commit check is not complete.

Not run here: the Medusa stack (hook, routes and workflows end to end), browser, timing, Redis, and log layers. Q's integrated matrix and U's browser phases own those. The `mikro_orm_migrations` history row name was confirmed on a disposable stack in Astra's supervised lifecycle run 3, which used Q's runner (not executed by S). The run also observed the loader refusing at start on an absent and on an incomplete schema, with no `/health`. The same schema state started with the switch off.

Known red at the S head alone: `mq401-headers` and `mq401-limits` ("every route has a row") list the three new internal routes. Q owns those rows, and they pass once Q's rows are combined.

## Rollback

Unset `MERQLOOM_C1_OWNER_EDIT_PROOF`. The module, job and routes then go away, and the GET backstop keeps any affected cart closed. Revert the branch for code. Disposable databases are discarded; nothing is retained.

## Browser-harness fixtures (runner only)

`scripts/c1-edit-fixtures.mjs` and its test (Astra: lifecycle PASS, browser harness START). No file in `apps/` refers to them, and a test checks that.
- **Pending:** `armPendingOnce` arms one real refresh failure per cart. The hook source (`faultHookSource`, copied to `faultHookPath` in the disposable source before its build, never committed) fails Medusa's `refreshCartItemsWorkflow` once, after the edit committed, with `MERQLOOM_C1_EDIT_FIXTURES=yes` on a disposable database only. The arm row is removed outside the workflow's transaction, so a rollback can't re-arm it. F8 S5 showed the native undo is refused by the fence, so the edit answers `saved` with totals pending.
- **Unknown:** `armUnknownOnce` holds the real writer after it consumed its grant, in its own transaction, on an advisory key a separate holder session owns, with a bound of `holdSeconds`. `waitForHeldWriter` reports when the writer is waiting. `releaseUnknown` disarms, unlocks, and resolves only once the writer's transaction has ended.
- **Read-failed:** `nativeReadAdapter` sits in front of the backend URL and answers 503 for `GET /store/carts/<hidden id>` only. The signed lookup and everything else pass through unchanged.
- **Safety:** every database step first refuses anything but a marked `c1_buyer_binding_*` database. `cleanup()` reverses the ledger newest first, runs every undo and reports failures.

Evidence, executed:
- **Offline test:** 7/7 in the networkless deps image.
- **Disposable PostgreSQL 16 with the real migration SQL:** 25/25. The run covers:
  - an install that leaves the schema state complete;
  - unarmed edits passing at once;
  - a held writer waiting with its grant consumed, while the resolver reports unknown;
  - a release ending in written, or, held past expiry, the late commit refused (no-write);
  - a holder that never releases cut off at the bound (no-write);
  - one-shot pending removal;
  - removal leaving the state complete.

Not run here: the hook inside Medusa and the adapter in front of the real backend. Those belong to Q's live browser stack.

### Fixture driver (Addendum E)

`scripts/c1-edit-fixture-driver.mjs` and its test connect the fixtures to Q's per-phase lifecycle (`beforePhase` and `afterPhase`), with no new service.
- **Agent:** one `docker exec -i <backend> node … agent` in the candidate backend container holds the runner and holder database sessions, the held lock and the native-read adapter (`0.0.0.0:19100` on the internal network, forwarding to `127.0.0.1:19000`). The storefront's `MEDUSA_BACKEND_URL` points at the adapter.
- **Phases:**
  - `fixture-setup` finds the single open saved C1 buyer cart line;
  - `pending` arms and then checks the line, grant and totals;
  - `unknown` and `other-device` hold the writer (240 s);
  - `unknown-resolved` releases it and waits for the writer's transaction to end, then checks the terminal outcome;
  - `read-failed` hides and then restores the read.
- **`pg`:** taken from the storefront package; under pnpm the backend package doesn't resolve it (checked in the pinned image).

Evidence, executed (networkless deps image):
- offline tests 8/8, and 33/33 together with the fixture and server tests;
- the agent mode loads and resolves `pg`, and fails closed without a `DATABASE_URL` or a reachable database.

Not run: the live stack, which needs a supervised slot.

#### Fixture driver fix (U review of da308e7)
- **Discovery:** it now finds the fixture buyer by its binding subject `<ctx.run>|c1edit-fixture` (buyer_binding, unrevoked and undeleted), not by any open C1 buyer cart. The edit phase leaves c1edit-owner's cart open in the same database. Email is never used.
- **Hold:** 300 s, the fixture maximum, to cover two phases of captures.

Evidence: offline 34/34 (driver, fixtures and server); the new test has two buyers plus an older run's cart and a revoked binding.

## edit-12 R1: per-submission answers (offline, 29 Dec 2026)
Cause (run a6fe1fa706ee3687, edit-12): both tabs share one browser session.
- The refused tab left a session-wide busy marker.
- Its render then took that marker and threw it away, returning 'unknown' because the other tab's pending edit was in the shared session.
- The session-wide notice could also be shown in the wrong tab.
Details are in the handoff record 20261229-OPUS-DIAG-C1-EDIT-TWO-TAB.md.

What changes (account/ownership.ts, account/cart-edit.ts):
- **Per-submission answer.**
  - Each action's answer is stored for that submission alone at `<session key>:feedback:<sha256(r)>` as `{ subject hash, sign-in hash, notice }`, with SET NX EX 120.
  - `r` is a fresh `newToken()` (64 hex) that only its own redirect carries: `/store/account?r=<r>` when there is an answer, bare `/store/account` otherwise.
  - The address never carries a lease, cart, identity, authorization or status. Referrer-Policy is same-origin, and URLs are not logged.
- **No shared fallback.** The session-wide `editNotice` and the `:edit-busy` marker are no longer written or read. The unused type field stays in session.ts.
- **Taking an answer.** `ownerCartEditView(token, session, buyer, correlation?)` (unknown and updating views gain `notice?: BusyNotice`) takes an answer only:
  - after the access and revoked checks;
  - for a view that shows it;
  - when the stored sign-in and subject match the current ones.
  It looks first, then takes once with GETDEL. unknown and updating, and read-failed with a pending edit, show only a busy answer. Any other answer is left to expire.
- **Unknown outcome.** It stores no answer, because the pending edit stays and the unresolved view already says so. This means a reload of the same `?r=` after the edit is resolved elsewhere can't repeat it (U's review nit; red then green in the follow-up commit).
- **Busy versus pending.** Busy means this request was refused by the session lock and sent nothing; it says nothing about the other edit. A pending edit already held, with the lock free, sends nothing and stores no answer, so the page shows its existing unresolved state.
- **Unchanged:** the write path, the quantity rules, the lease and resolver, and Check again when refused by the lock (no answer).

Evidence (executed in networkless containers from merqloom-c1-matrix-deps:35f12660730a3139, Node 22.23.4):
- **Red, at 77eb43c (tests only):** `node --test scripts/c1-edit-server.test.mjs` gave 19 pass, 6 fail, all six of them the new R1 tests.
- **Green, at the fix commit:** the same command gives 25/25. Six earlier tests now read the answer through the new channel with the same values; the refusal test also asserts the session is not written, and the once and busy tests also assert another tab gets nothing.
- `tsc --noEmit` for the storefront: 0. eslint on both files: 0.
- Regressions: auth-02 14/14, c1-receipt-privacy 4/4, f4-cart-lookup 34/34, dx-o-orders 21/21, c5b-dispatch-api 32/32, c1-edit-fixtures 7/7, c1-edit-fixture-driver 8/8.
- Not run: the browser harness, the panel suite (U's files), a live run, `next build`.

Rollback: revert the fix commit and then 77eb43c.
