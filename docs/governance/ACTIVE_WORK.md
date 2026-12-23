# Active work · 23 December 2026

Snapshot only. Recheck remote state and the latest [handoff](HANDOFF_PROTOCOL.md) before acting.

Roles, as Xyrel approved on 20 December 2026 ([roles](AGENT_ROLES.md), [decisions](DECISION_REGISTER.md)):
- Astra orchestrates, reviews and accepts.
- Opus is the primary backend engineer and the conditional successor.
- Sonnet is the primary frontend and browser engineer.
- Sol is reserve.

No automatic product release. The historical C2 integration base is `b5ddec3c75232146ff8fc688b7c6035476da7c24`, including the #84 contract clarification at 9f72695.

| Scope | Disposition | Next owner |
| --- | --- | --- |
| C1-S1a and S1b | [Bootstrap](../verification/C1-BOOTSTRAP.md) #60 and [receipt proof](../verification/C1-RECEIPTS.md) #61 accepted in isolation | Retain PHP and USD regression coverage |
| C1-S2a and S2b1 | [Contract](../handoffs/C1-BUYER-OWNERSHIP.md) #62 and [private binding](../verification/C1-BINDING.md) #63 accepted, default off | No live customer activation |
| C1-S2b2 | [PR #64](https://github.com/XVDev21/merqloom-dev/pull/64) accepted by acting lead Opus and merged at 5559226d566d91c72b47ad0fb63319d2f9399d1b with Xyrel's approval. Head e3c35cee111a1946e3559f8efd4a0f6ed4857c2d. [Disposable proof](../verification/C1-TRANSFER.md), default off | No public activation. Its recorded limits stay open |
| C1 conflict contract | #66 at cbef508 and #67 at bbcb3ab record [Entry v1.1](../handoffs/C1-ENTRY.md) and [owner decisions](DECISION_REGISTER.md) | Any open account cart blocks adoption, including an empty cart. Sign-out disconnects the guest cart without deleting it |
| C1 conflict signal | #68 at 3d30850 implements the scoped private 409 response | No merging or implicit replacement |
| C1-U | #69 at d9e067c adds the [eight buyer entry states](../verification/C1-ENTRY-UI.md) | Preserve the allowlist and sign-out behavior |
| C1-S2c | #70 at 8e55079 adds the [storefront ownership proof](../verification/C1-S2C.md) | Default off. Adopted carts are read-only and visible only in the owner account after verification |
| Handback record | #71, head a974da5, merged at 4700e0e | Historical reconciliation of the 19 December handback |
| C1-P1-S receipt fence | #72, head 05d7cb5, merged at d1f30c5. [Private receipt exclusion](../verification/C1-RECEIPT-PRIVACY.md) on logout, expiry and buyer replacement | No reattachment or automatic reconciliation |
| C1-P1-T browser journeys | #73, head abbdaab, merged at 298a127. [Receipt privacy browser journeys](../verification/C1-RECEIPT-PRIVACY-BROWSER.md) | Disposable only, not in hosted CI |
| C1-P2-O matrix runner | #74, head 78c5c78, merged at 3934ce4. [One-command runner](../verification/C1-MATRIX-RUNNER.md): 26/26 with verified cleanup | Local only, not in hosted CI |
| C1-P2-T in-flight expiry | #75, head 0205a48, merged at 542b6f5. [Expiry with page visits during a held completion](../verification/C1-EXPIRY-INFLIGHT.md): base red, #72 green on each first route | One run per route |
| C1-P3-A transfer audit | #76, head 4a8f4fe, merged at fc01a07. [Read-only disposable audit](../verification/C1-TRANSFER-AUDIT.md), detection only (D1–D3) | No repair, retry or pilot database access |
| C1-P3-T quiet expiry | #77, head 29814cf, merged at 8382419. [Expiry with nothing touching the browser](../verification/C1-QUIET-EXPIRY.md): base refused the next guest add, #72 passed twice | Not in hosted CI |
| C1-P4 | #79 and #80 merged. [USD account mode](../verification/C1-ACCOUNT-USD.md) and [browser regression](../verification/C1-ACCOUNT-USD-BROWSER.md) | Disposable direct carts only |
| C1 combined verification | [Backend](../verification/C1-INTEGRATED-BACKEND.md) #82 and [browser](../verification/C1-INTEGRATED-BROWSER.md) #83 at common test base bf852c3 | Accepted for isolated readiness work only |
| C2-S1 | Opus owns the private [SetupView v1](../handoffs/C2-SETUP.md) GET and HEAD route, Medusa reads and guarded runner | Merged #86 at 7b18daa, disposable only |
| C2-U1 | Sonnet owns the isolated checklist, decoder and browser tests against [22 responses](../handoffs/C2-SETUP.json) | Merged #85 at b5ddec3 |
| C2-I | Accepted in the disposable environment at `3c4cb04` after #87–89 | Keep off outside isolated tests |
| C2-P | Accepted in isolation at `5011d0a` after #92, #91 and #93 | Preserve private flags and run 14 evidence |
| C2-Products P1 | [Operator-assisted product setup](../handoffs/C2-PRODUCT.md) · accepted in isolation at `1b3cf60` | Operator maintains native products. Merchant reviews checks and shares a request manually. |
| C2-PUB | [Publication and restore](../handoffs/C2-PUBLICATION.md) · contract #101, then #103, #104 and #102 merged at `fe1d2b6` | Disposable proof only. [API](../verification/C2-PUBLICATION-API.md) and [browser](../verification/C2-PUBLICATION-BROWSER.md) evidence. Three review notes stay open (below) |
| Merchant Google | [Contract](../handoffs/MERCHANT-GOOGLE.md) #105, #107 and #110 · implementation #106, #108, #109 and #111 merged at `ae4bf89` | Local preview only. `/sign-in` is the single merchant entry. Live tenant changes stay with Xyrel |

## C2 product setup

The contract #94 and implementation #95, #97 and #96 merged in that order. See [operator boundaries](../verification/C2-PRODUCT-API.md) and [merchant journeys](../verification/C2-PRODUCT-BROWSER.md). Preview shows eligible published variants only. A private introduction does not make a published item private. No merchant Admin entitlement was added.

Opus’s acting lead assignment ended when Astra resumed orchestration on 21 December 2026 at the C2 publication design handoff. Xyrel approved #98, #99 and #100. All twelve checks passed before merge and all six main checks passed through `fdaf616`. Hardening run H2 covered 47 disposable browser phases. The retail browser request discrepancy has not been reproduced in the parity suite. Native titles with unsupported characters can still block the entire preview. The API accepts internal U+2028 and U+2029 separators that the storefront decoder rejects. No title rules changed in P1-H.

## C2 publication and restore

The [contract](../handoffs/C2-PUBLICATION.md) and [examples](../handoffs/C2-PUBLICATION.json) merged as #101 at `0a2253a`. Opus wrote the producer (#102), Sonnet the interface (#103) and Astra the integration (#104). After the shared checkout was lost on 23 December, Astra recovered the exact integration commit and Opus reran the combined proof (run `ab1e39a29d27d0f9`: publication API, C2-I 8/8, C2-P 16/16, P1 23/23 and publication 15/15 browser phases, cleanup verified). Xyrel approved the merges, in the order #103, #104, #102, at `fe1d2b6`. The [pilot](../roadmap/COMMERCIAL_PILOT.md) still needs real policy approval. No live activation, retained migration or title-rule change.

Open review notes, non-blocking: (a) "Review changed" shows the setup failure message; (b) a failed publication read fails the whole setup page closed; (c) the 10 s publication read timeout is shorter than the 15 s slow-mode check.

## Merchant Google access

Xyrel approved Google for merchant entry on 23 December 2026 and took Opus as acting lead while Codex was at its usage limit. Contract #105, Amendment 1 #107 (one entry page) and Amendment 2 #110 (`/sign-in` only, `/merchant-auth/google`). Opus wrote the backend exchange (#106) and the entry route and session (#108, #110). Sonnet wrote the entry page (#109, #111). Each pair was cross-reviewed and passed the combined disposable runner, and Xyrel approved each merge. Settings are off by default. Xyrel installed the merchant client settings on the local preview and completed a live Google registration there. Known limits are listed in the [architecture record](../architecture/MERCHANT_GOOGLE.md).

## C2 integration

Xyrel authorized #87–89 after the combined disposable proof. See the [API record](../verification/C2-INTEGRATED-API.md) and [browser record](../verification/C2-INTEGRATED-BROWSER.md). The previous worktrees and the local 1319Z release are historical. Keep proof flags off outside disposable verification.

## C2 readiness release

Xyrel approved the two implementation assignments on 20 December. The common base is `dab09fce85eda7da0021503918cf9e171ef070c2`. Opus worked in the original `~/merqloom-c2-setup-opus` worktree and Sonnet used `~/merqloom-c2-setup-sonnet`. Exact path reservations are in the shared clone’s Git common directory under `merqloom-handoffs/20261220T0815Z-C2-READY.md`. Preserve the shared checkout on accepted main. The engineers share one heavy build slot. Sonnet can develop the component against fixtures in parallel.

Use only isolated commercial proof infrastructure. Keep the existing onboarding flow when the proof is off. Both engineers cross-review and Astra independently reviews their submitted revisions. Verify the integrated panel with the real private endpoint before acceptance. Roll back by withholding or reverting the scoped changes without modifying saved merchant data. Preview, publication, schema changes, pilot access and checkout remain outside this release.

### Temporary C2-S1 transfer

On 20 December at 08:38 UTC, after Opus reached its usage limit, Astra verified the clean worktree, stopped jobs and released build lock. Sol acknowledged the transfer as sole writer on `feat/c2-setup-view`, preserving Opus’s local commit `0a009ded770a5524628d2cdd07d45583a12ecf46`. The corrected revocation race still needed verification at handoff. Sol added the runner and a native revocation test. The seven reserved paths and build lock rule are unchanged. See `merqloom-handoffs/20261220T0838Z-C2S1-SOL.md` in the shared Git directory. The temporary transfer ended at the handback below.

At 10:53 UTC, after Sol reached the usage limit, Astra verified there was no active worker or build lock. Opus resumed sole ownership in the same worktree at `e6d3542` with Sol’s unstaged native revocation test preserved. The shared record is `merqloom-handoffs/20261220T1053Z-C2-RESUME.md`. Sol returns to reserve. Verification and independent review subsequently passed in #86. Astra remains lead and Sonnet retains the UI.

## Evidence

**19 December handback.** Xyrel authorized Opus to lead while Codex was unavailable, and approved each merge. Sonnet wrote the scoped changes and Opus reviewed them. Astra acknowledged the handback at `8e55079`. The handback evidence (matrix reruns on #64 and #68, the PHP and USD smoke, the #70 browser phases) is recorded in [S2c verification](../verification/C1-S2C.md) and the [progress log](../roadmap/PROGRESS.md).

**C1-P1 to P3 (19–20 December).**
- Astra released each slice and wrote #71.
- In C1-P1, Sol wrote #72 and Sonnet wrote #73, and Opus gave an independent read-only review (C1-P1-R and the follow-up).
- In C1-P2 and C1-P3, Opus wrote #74 and #76 and Sonnet wrote #75 and #77. Each cross-reviewed the other's head.
- Astra reviewed independently. Corrections from Sonnet and Astra were applied to #74 and #76 before merge. Xyrel approved the merges.
- Each PR's reviewed head had four successful hosted checks.
- Post-merge Foundation and Compose runs on 8382419 succeeded (Astra reports 14 of 14 post-merge checks for the series).
- Hosted CI does not run the C1 transfer matrix, the audit fixtures or the C1 browser specs. Their evidence is the disposable runs in each linked document.

## Open before C1 closure

C1 is isolated proof work. Nothing here is a C1 commercial sign-off.

1. **Receipt privacy after disconnection.** #72 fences detached pending receipts on logout, expiry and buyer replacement. No reattachment or recovery path exists for a disconnected owner. Lock contention during login is not separately proven.
2. **Unresolved transfers.** Under D1–D3, C1 only detects them, in disposable databases. A pilot operator has no signal for an unresolved, revoked or owner-conflicted transfer. The reverted-owner-after-completion case (lock release failure) is detected only by a synthetic fixture and is not fixed. Single-instance locking, and changed customer-group or quantity prices, remain unverified.
3. **Production activation of buyer binding.** The binding and transfer migrations run only on the marked disposable `c1_buyer_binding_*` databases, behind proof flags. No released path enables buyer ownership in a deployment database.
4. **Commercial USD at the storefront.** #79 enables direct cart USD on the commercial profile in disposable account mode and preserves the disposable simulation path. Supplier proof remains PHP. Enabling commercial USD outside the disposable profiles requires a separate release.
5. **Combined verification.** #82 and #83 cover the same code revision in separate test profiles. The USD account rehearsal does not establish buyer ownership on that same installation. Remaining gaps include a unified profile, hosted C1 suites, and a separately authorized live populated-cart check.
6. **Checkout of adopted carts.** Owner-authorized cart edits and checkout need a separate backend release. The public journey stays at the signed-in cart.

## Pilot gates (separate from C1 closure)

These stay closed until Xyrel decides on each:
- live identities and providers
- staging or production deployment
- payment (C4)
- supplier dispatch (C5)
- O5 business, tax, privacy, delivery and returns content
- any trading

Public presentation still needs decisions on policy content, visibility, version history and restore. Draft creation counts toward setup progress only. These are listed in the C2-PRE checkpoints.

See the [task ledger](../roadmap/TASKS.md).
