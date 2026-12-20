# Decision register

| Date in Manila | Decision | Boundary |
| --- | --- | --- |
| 17 December 2026 | [Commercial pilot](../roadmap/COMMERCIAL_PILOT.md) and [ADR-008](../decisions/ADR-008-commercial-pilot.md) | One assisted merchant per deployment, PH first, USD commercial default, preserve PHP history. International markets disabled pending approval. |
| 18 December 2026 | [C1 development](../handoffs/C1-ENTRY.md) | Isolated proof and reviewed contracts. Public journey stops at signed-in cart. |
| 19 December 2026 | Xyrel authorized Claude onboarding and bidirectional continuity | [Roles](AGENT_ROLES.md) and [transfer protocol](HANDOFF_PROTOCOL.md) govern succession. Existing holds continue. |
| 19 December 2026 | [Account cart conflict](../handoffs/C1-ENTRY.md): any open account cart, including an empty one, blocks guest cart adoption | EntryView v1.1 offers no view or release of that cart. No implicit merge or replacement. |
| 19 December 2026 | [Sign-out after a cart conflict](../handoffs/C1-ENTRY.md) disconnects the guest cart from the browser session | The cart is not deleted. The next person on the device does not receive it. |
| 20 December 2026 | Roles for C1-P2 onward, recorded in Astra's C1-P2 release. Astra orchestrates, reviews and accepts. Opus is the primary backend engineer and the successor. Sonnet is the primary frontend and browser engineer. Sol is reserve. See [roles](AGENT_ROLES.md) | Independent non-author review and Xyrel's approval per PR stay required. Opus becomes acting lead only on confirmed Codex quota exhaustion, never inferred from silence, with a recorded takeover and a handback before Astra resumes |
| 20 December 2026 | C1 unresolved transfer handling (C1-P3 release). D1: C1 detects and reports only. D2: a designated native Admin operator handles revoked access and ownership conflicts. D3: disposable test databases only | No retry, repair, release or ownership mutation. No new access rights or Admin UI. No pilot or retained access, even read-only, and no override |
| 20 December 2026 | Merges of #71–#77 | Xyrel approved each merge. Astra merged them after independent review. No live activation |
| 20 December 2026 | Xyrel authorized merges #78–80 and #81–83 and released [C2 readiness](../handoffs/C2-SETUP.md) | Private disposable API and checklist only. Revert or withhold scoped changes to roll back. All pilot and publication gates remain in force. |
| 20 December 2026 | Xyrel approved #84–86 and released C2 integration | Private disposable verification only. No public Store changes. |
| 21 December 2026 | Xyrel approved #87–89 and requested the next milestone | Isolated readiness accepted. Prepare the private presentation contract. Revert scoped changes to roll back. No live enablement, trading or publishing. |

The commercial plan remains authoritative for O1–O7. Xyrel alone approves expenditure, new access, credentials, external data transfer, provider and supplier commitments, pricing, policies, production or staging rollout, destructive changes and significant architecture deviations. Neither platform may grant itself new permissions. When blocked, state affected work, options, consequences and recommendation. Wait for an explicit answer before that action. Record decision, date, scope, rollback and any expiry. Never store credentials here.
