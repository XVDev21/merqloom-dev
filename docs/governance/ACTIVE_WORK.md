# Active work · 20 December 2026

Snapshot only. Recheck remote state and the latest [handoff](HANDOFF_PROTOCOL.md) before acting.

Roles, as Xyrel approved on 20 December 2026 ([roles](AGENT_ROLES.md), [decisions](DECISION_REGISTER.md)):
- Astra orchestrates, reviews and accepts.
- Opus is the primary backend engineer and the conditional successor.
- Sonnet is the primary frontend and browser engineer.
- Sol is reserve.

No automatic product release. Main is `83824192be6d2efb4162971647aa1595e9e645e2`, which includes #71–#77.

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
| C2 preparation | Read-only proposals only (C2-PRE-S, C2-PRE-U), in local handoff checkpoints | No C2 implementation release |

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
4. **Commercial USD at the storefront.** In `apps/storefront/src/app/store/cart-native.ts`, `checkoutCurrency` returns USD only when all of these hold:
   - the purchase is not a supplier-proof purchase (`access` is the supplier-proof buyer access from `buyerForCart`, which exists only when `session.supplierBuyerId` is set; it is not sign-in)
   - checkout is in simulation, which `checkout-mode.ts` allows only with `MERQLOOM_CHECKOUT_MODE=simulation` and a disposable flag
   - `MERQLOOM_BOOTSTRAP_PROFILE` is `commercial`

   Otherwise it returns PHP. A USD-only commercial install therefore cannot reach buyer Add, or supplier-proof checkout, outside disposable simulation. Signed-in account buyers of direct products get USD only inside that simulation. Found in Sonnet's C1-RECORD journey check and confirmed in source at 8382419.
5. **Combined verification.** Rerun the combined PH/USD install, PHP compatibility, merchant and buyer isolation, entry browser and restart cases on one common base. Make the repeatable C1 checks part of hosted verification. A populated-cart check on a real approved tenant needs scope confirmation.
6. **Checkout of adopted carts.** Owner-authorized cart edits and checkout need a separate backend release. The public journey stays at the signed-in cart.

## Pilot gates (separate from C1 closure)

These stay closed until Xyrel decides on each:
- live identities and providers
- staging or production deployment
- payment (C4)
- supplier dispatch (C5)
- O5 business, tax, privacy, delivery and returns content
- any trading

C2 publication and preview also need decisions on the policy content source, whether a draft product counts, and a presentation revision model. These are listed in the C2-PRE checkpoints.

See the [task ledger](../roadmap/TASKS.md).
