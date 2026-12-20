# C2-S1 · SetupView v1 private API

Release: C2 readiness v1 (Astra, 20 December 2026 08:15 UTC), resumed by Opus under the 10:53 UTC handback. Writers:
- Claude Opus: the producer, the suite and this record.
- Codex Sol (reserve turn, 08:38–10:53 UTC): `scripts/c2-setup-runner.mjs` and the native revoke-and-repeat test. Opus reviewed and inherited both unchanged.

Base: `dab09fce85eda7da0021503918cf9e171ef070c2`. Contract: [C2-SETUP.md](../handoffs/C2-SETUP.md) and its 22 canonical responses in [C2-SETUP.json](../handoffs/C2-SETUP.json).

This is a disposable readiness proof only. It is not a commercial sign-off, publication or pilot acceptance.

## What changed

The change touches four source files.

### `modules/merchant-applicant/activation.ts`

`liveAssignment` factors out the existing live assignment checks: applicant row, revocation, the single live store, and an owner with an emailpass identity. The activation draft and the setup view both use it, and `readActivation` behaves as before.

### `modules/merchant-applicant/setup-view.ts`

This is the producer.

- **When it is enabled.** The proof is enabled only when all of these hold:
  - `MERQLOOM_BOOTSTRAP_PROFILE=commercial`;
  - `MERQLOOM_C2_SETUP_PROOF=yes`;
  - `DATABASE_URL` names `mq_c2_setup`;
  - the database-level marker `merqloom.c2_setup=enabled` is found in `pg_db_role_setting`, with `setrole = 0` and `current_database()`.

  `current_setting()` is never used, so a session option cannot enable the proof. The application never sets the marker.
- **Assignment check.** The applicant's live assignment is read before the catalog and re-read after it. If access is lost in between, the response is `waiting` or `unavailable` with no details. If the store, owner, name or revision changed, the response is 503. Revisions are never mixed.
- **Catalog read.** The catalog is read in one `REPEATABLE READ READ ONLY` transaction, so a write fails rather than being hidden. The store default channel, region and currency are resolved server-side, and no caller scope is accepted.
- **Bounds.** At most 200 draft or published products and 1,000 variants are read in the bound channel, each with one extra row to detect overflow. Configuration reads are capped at 1,000 rows. Exceeding a bound gives 503.
- **Checks, in contract order:**
  - **Price:** an active USD base price outside price lists, with at most a PH `region_id` rule and a quantity range that includes 1, plus a native anonymous calculated USD amount for quantity one.
  - **Source:** product metadata says direct, and there is no non-deleted supplier mapping link.
  - **Inventory:** managed, with no backorder.
  - **Location:** an active location linked to the channel, checked independently of inventory levels.
  - **Availability:** one linked location covers every component for one unit after reservations, never pooled across locations.
  - **Shipping:** configuration only, by the contract's precedence. An option qualifies only if it is flat, has a PH country zone, and carries exactly one `eq` rule each for `enabled_in_store` true and `is_return` false, with no other condition. Only a qualifying option is judged on currency (USD present gives done, absent gives SHIPPING_PRICE_NOT_USD, conditional only gives unknown). Flag rules are evaluated with their operator (`eq`, `ne`, `in`, `nin`) against the store context: a certain failure excludes the option as disabled or return, and any other operator or extra condition is unknown. Price links are indexed per option, and each option is classified once.
  - **Kit completeness:** an active variant-inventory link to a missing or deleted inventory item, or an invalid `required_quantity`, returns 503. A required component is never silently dropped.
- **Candidates.** They are narrowed predicate by predicate, and the predicate that removes the last candidate is reported. One variant's price is never combined with another's inventory.
- **Consistency.** The contract's consistency rules are enforced before responding. A contradiction becomes 503.

### `api/merchant/applicant/setup/route.ts`

GET, with HEAD answered by the same handler and no body. It sends `Cache-Control: private, no-store`. With no verified applicant it returns 401 `{"code":"APPLICANT_UNAUTHORIZED"}`; otherwise it returns the view. The response carries no IDs, names, prices, quantities or messages.

### `api/middlewares.ts`

This is the only change to that file, for setup only.

- Outside the verified proof, GET and HEAD return an empty private 404 before authentication or any setup read.
- Inside the proof, bearer authentication allows unauthenticated requests through, so the handler can send the contract's 401 body. Medusa's own 401 has a different body.
- Every error on the path becomes 503 `{"code":"SETUP_UNAVAILABLE"}`.

## Verification

The first proof ran at `3025e74`. After Astra's and Sonnet's review of #86, the final proof ran at `2c74313`, with a red run before it at `def0394`, which has the new tests and the old producer. Each is one run of `node scripts/c2-setup-runner.mjs`. Sonnet's review nit then changed shipping USD prices to be indexed per option link rather than per price set (`89b4d86`). The proof was run again at `89b4d86` with the same results: closed phases 2/2 and 2/2, suite 35 pass, 0 fail, 1 skipped, lint 0 errors, typecheck and build pass, cleanup verified. The results below match that run.

### Review fixes, red then green

| Regression scenario | Red at `def0394` (old producer) | Green at `2c74313` |
| --- | --- | --- |
| A PH province-only flat option without USD is unverified, not "missing USD" | fail: SHIPPING_PRICE_NOT_USD | pass |
| A subnational option outranks a qualifying option without USD | fail: SHIPPING_PRICE_NOT_USD | pass |
| Disabled and return options are excluded whatever the operator (`ne`, `in`, `nin`) | fail: SHIPPING_UNVERIFIED | pass |
| An active kit link to a deleted inventory item is 503, never a pass | fail: assigned view returned | pass |
| Extra or non-explicit option conditions cannot be verified | pass (already held) | pass |
| A positive option outranks unverifiable and non-USD options | pass (already held) | pass |

In the red run every earlier subtest still passed (30 pass, 5 fail counting the parent test, 1 skipped).

### How the runner works

- It acquires `c2-heavy.lock` atomically and releases it after cleanup.
- It builds labelled synthetic containers on an internal network with no published port.
- PostgreSQL runs on tmpfs, alongside Redis and a worker container. The worker uses a dependency image built from the committed manifests.
- It migrates the commercial profile, then runs backend `medusa lint`, `typecheck` and `build`.
- It then runs three backend phases.
- It removes only its own labelled containers, networks and images.

The first launch refused with `EEXIST` on the lock because a peer still held it. It created nothing and was relaunched once.

### Results

| Phase | Result |
| --- | --- |
| Backend lint, typecheck, build | Lint: 0 errors. Its 5 warnings are in existing fixture scripts `mq203a-routing-fixture.ts`, `ux003-catalog-test.ts` and `ux003-demo-catalog.ts`, none changed here. Typecheck and build passed. |
| Proof flag unset | 2/2. GET and HEAD, with and without a token, give an empty 404 with `private, no-store`. Activation is unaffected (401). The target-refusal test also passes. |
| Flag set, database marker absent, `PGOPTIONS` claiming the marker | 2/2. Still an empty 404: the session spoof is not accepted. |
| Marker set by the runner, flag set | 35 pass, 0 fail, 1 skipped (the closed probe, by design). The 33 subtests are the 27 below plus the 6 review regressions above. |
| Cleanup | `Disposable worker termination and cleanup verified.` Lock removed; 0 `c2` containers afterwards. |

### The original 27 subtests

All passed.

**Credentials.** Missing, malformed and expired (signed, past `exp`) applicant tokens, a native Admin token and a registered customer token each give 401 with the exact contract body on GET, and an empty 401 on HEAD.

**Waiting, empty and canonical states.** Each canonical body below was compared with `deepStrictEqual` against `C2-SETUP.json`, requested twice for determinism, and checked with HEAD for status and an empty body.
- `waiting` for applicants A and B.
- `empty` at revision 0.
- The other 17 assigned bodies: `draft`, `phpOnly`, `groupOnlyPrice`, `operatorRegion`, `splitPriceStock`, `sourceUnknown`, `supplierMappingConflict`, `unmanaged`, `backorder`, `noLocation`, `missingLevel`, `unlinkedStock`, `noDelivery`, `deliveryCurrency`, `unverifiedShipping`, `conditionalDelivery` and `catalogConfigured`.

Each assigned body is compared with the live activation revision substituted; the contract's revisions are illustrative. The fixtures are real native records created through the authenticated Admin API: products, prices, price lists with customer groups, stock locations and channel links, inventory items and kits, levels, fulfillment sets, service zones, shipping profiles and options. Each scenario removes its own records afterwards. Negatives inside these scenarios:
- **Price:** a group-only price list; a USD price starting at quantity 2.
- **Records that must not count:** a fully configured product in another channel; a deleted product.
- **Cross-variant:** split price and stock across variants; a two-component kit stocked at two linked locations (no pooling).
- **Location:** stock only at an unlinked location.
- **Shipping options:**
  - US-only;
  - mismatched shipping profile;
  - at an unlinked location;
  - return option;
  - disabled;
  - PHP-only flat option;
  - PH subnational zone outranking a missing USD price;
  - USD price conditional on `item_total`.

**Reads write nothing.**
- A row fingerprint (count and ordered md5) of every public table is identical before and after 30 reads (GET and HEAD for A, GET for B).
- `pg_stat_user_tables` insert, update and delete totals are unchanged after the statistics flush interval.

**No stale cross-user response.** Alternating A and B: B always receives only `waiting`.

**Bounds.**
- 200 products in the channel gives 200; 201 gives 503 `serviceFailure` on GET and HEAD.
- 1,000 variants gives 200; 1,001 gives 503.
- After cleanup the view returns `catalogConfigured` again.

**Owner removal.** Soft-deleting the store owner gives `unavailable` (`revoked`). Restoring it brings the assigned view back.

**Races.** A blocker session holds `region_country`, which only the producer's catalog read touches, in access-exclusive mode until the request is seen waiting on it.
- If the activation name is saved at that point (revision 1 to 2), the response is 503 `serviceFailure`, never a mixed view. The next read is `catalogConfigured` at revision 2.
- If the assignment is revoked at that point, the response is the `revoked` body (version and status only). B still sees `waiting`.

**Native operator path (Sol).**
- The SQL revocation from the race is reset.
- The real `merchant-activation.ts revoke` runs twice: both runs succeed and the view stays `revoked`.

### What the 22 canonical responses cover

- All 18 assigned bodies.
- `waiting` and `revoked`.
- `unauthorized` (401).
- `serviceFailure` (503, from the bounds and the revision race).

## Limits and gaps

- **Fixtures written without the Admin API:**
  - The supplier mapping conflict writes `supplier`, `supplier_mapping` and the variant link with SQL, because no native Admin route creates mapping links.
  - Owner removal soft-deletes and then restores the user row with SQL.
  - The revocation race revokes the activation row with SQL, because the native CLI's own boot would wait on the held table. The native CLI revoke is proven separately, without the lock.
  - All of these touch only the disposable database.
- **Shipping is configuration only.** Coverage cannot be proven without a cart. Pickup fulfillment sets are not treated as delivery.
- **Incomplete kit simulated with SQL.** The kit regression soft-deletes an inventory item with SQL while its link stays active. I did not establish whether native Admin deletion can produce that state.
- **Calculated price.** The native calculated price is read through the pricing module's own connection, outside the read-only snapshot. Assignment and revision are rechecked after all reads; there is no cross-module transactional claim. That call also runs while the read transaction holds a pooled connection, so heavy concurrency could exhaust the pool (Sonnet's review note). This is acceptable at proof scope and would need moving outside the transaction before wider use.
- **No red run on the base.** The base has no setup route, so the suite was not run there. The negatives above are the regression evidence, and Sonnet's decoder (#85) is reviewed separately.
- **Run count and CI.** One run. Hosted CI does not run this suite. There is no browser or Next integration here; Astra's C2-I owns that.

## Rollback

Withhold or revert this pull request. Native commerce, drafts and existing activation behaviour are unchanged. The route is closed unless the disposable proof flag, database name and database marker are all present.
