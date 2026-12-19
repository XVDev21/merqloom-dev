# Active work · 19 December 2026

Snapshot only. Recheck remote state and the latest [handoff](HANDOFF_PROTOCOL.md) before acting. Astra leads. Opus is standby lead. Xyrel authorized continuity and Claude onboarding. No automatic product release.

| Scope | Disposition | Next owner |
| --- | --- | --- |
| C1-S1a and S1b | [Bootstrap](../verification/C1-BOOTSTRAP.md) #60 and [receipt proof](../verification/C1-RECEIPTS.md) #61 accepted in isolation | Retain PHP and USD regression coverage |
| C1-S2a and S2b1 | [Contract](../handoffs/C1-BUYER-OWNERSHIP.md) #62 and [private binding](../verification/C1-BINDING.md) #63 accepted, default off | No live customer activation |
| C1-S2b2 | [PR #64](https://github.com/XVDev21/merqloom-dev/pull/64) accepted by acting lead Opus and merged at 5559226d566d91c72b47ad0fb63319d2f9399d1b with Xyrel's approval. Head e3c35cee111a1946e3559f8efd4a0f6ed4857c2d. [Disposable proof](../verification/C1-TRANSFER.md), default off | No public activation. Its recorded limits stay open |
| C1 conflict contract | #66 at cbef508 and #67 at bbcb3ab record [Entry v1.1](../handoffs/C1-ENTRY.md) and [owner decisions](DECISION_REGISTER.md) | Any open account cart blocks adoption, including an empty cart. Sign-out disconnects the guest cart without deleting it |
| C1 conflict signal | #68 at 3d30850 implements the scoped private 409 response | No merging or implicit replacement |
| C1-U | #69 at d9e067c adds the [eight buyer entry states](../verification/C1-ENTRY-UI.md) | Preserve the allowlist and sign-out behavior |
| C1-S2c | #70 at 8e55079 adds the [storefront ownership proof](../verification/C1-S2C.md) | Default off. Adopted carts are read-only and visible only in the owner account after verification |

## Handback and evidence

Xyrel authorized Opus to lead while Codex was unavailable and approved each merge. Sonnet wrote the scoped changes and Opus reviewed them. Astra acknowledged the 19 December handback at main `8e55079f4e8ffe4835873f4850d9e72274a4db9e`. Opus and Sonnet are on standby. No new implementation assignment or rollout.

Opus independently reran the disposable transfer matrix on #64 (20/20) and #68 (26/26). The PHP and USD smoke record was taken on 5559226. Sonnet reported 17 browser phases and 27 matrix scenarios on the #70 correction. The two privacy regressions cover a different buyer signing in during pending completion and a revoked buyer reading adopted cart data. The separate #69 browser script was not rerun after the final change.

Astra verified the six merges and their four hosted checks each, both post-merge jobs for #70, the privacy guard source and the allowlisted panel render test (1/1). The browser and interruption results above come from the handback. Hosted CI does not run those C1 suites.

## Open before C1 closure

1. Protect pending guest receipts after sign-out on shared devices. Another signed-in buyer starts empty, but someone on the same browser before another login can still see a completing guest order. Cover lock contention during login and recovery after disconnection.
2. Reconcile unresolved transfers and mismatches between a completed intent and a reverted owner. Check lock release failure, single-instance locking, and changed customer-group or quantity prices before enabling mutations.
3. Rerun the combined PH/USD install, PHP compatibility, merchant and buyer isolation, entry browser and restart cases on a common base. Make repeatable C1 checks part of hosted verification.
4. Owner-authorized cart edits and checkout need a separate backend release. Keep the public endpoint at the signed-in cart and the live provider and deployment gates closed.

See the [task ledger](../roadmap/TASKS.md).
