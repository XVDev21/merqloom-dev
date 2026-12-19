# Active work · 19 December 2026

Snapshot only. Recheck remote state and the latest [handoff](HANDOFF_PROTOCOL.md) before acting. Astra leads. Opus is standby lead. Xyrel authorized continuity and Claude onboarding. No automatic product release.

| Scope | Disposition | Next owner |
| --- | --- | --- |
| C1-S1a and S1b | [Bootstrap](../verification/C1-BOOTSTRAP.md) #60 and [receipt proof](../verification/C1-RECEIPTS.md) #61 accepted in isolation | Retain PHP and USD regression coverage |
| C1-S2a and S2b1 | [Contract](../handoffs/C1-BUYER-OWNERSHIP.md) #62 and [private binding](../verification/C1-BINDING.md) #63 accepted, default off | No live customer activation |
| C1-S2b2 | [PR #64](https://github.com/XVDev21/merqloom-dev/pull/64) accepted by acting lead Opus and merged at 5559226d566d91c72b47ad0fb63319d2f9399d1b with Xyrel's approval. Head e3c35cee111a1946e3559f8efd4a0f6ed4857c2d. [Disposable proof](../verification/C1-TRANSFER.md), default off | No public activation. Its recorded limits stay open |
| C1-S2c / C1-U | Next. Gated on the [conflict-state contract](../handoffs/C1-ENTRY.md) v1.1 and a direct release | Sol holds the producer signal and S2c. C1-U writer named at release |

Xyrel made Opus acting lead on 19 December while Astra was out of quota. The window runs until about 12:35 local, when Astra resumes and acknowledges the handoff records.

Opus independently reran the transfer interruption matrix on head e3c35ce: 20 of 20 scenarios passed, as did the original suite on a fresh database. Opus did not rerun the upgrade, combined supplier or default-off profiles or the safeguard mutants; those rest on the author's runs and hosted checks. Hosted CI does not run the matrix.

[Entry v1.1](../handoffs/C1-ENTRY.md) defines the conflict state Sonnet found missing. Preserve both carts and block implicit replacement. Its two open decisions need Xyrel. See the [task ledger](../roadmap/TASKS.md).
