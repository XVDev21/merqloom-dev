# Decision register

| Date in Manila | Decision | Boundary |
| --- | --- | --- |
| 17 December 2026 | [Commercial pilot](../roadmap/COMMERCIAL_PILOT.md) and [ADR-008](../decisions/ADR-008-commercial-pilot.md) | One assisted merchant per deployment, PH first, USD commercial default, preserve PHP history. International markets disabled pending approval. |
| 18 December 2026 | [C1 development](../handoffs/C1-ENTRY.md) | Isolated proof and reviewed contracts. Public journey stops at signed-in cart. |
| 19 December 2026 | Xyrel authorized Claude onboarding and bidirectional continuity | [Roles](AGENT_ROLES.md) and [transfer protocol](HANDOFF_PROTOCOL.md) govern succession. Existing holds continue. |
| 19 December 2026 | [Account cart conflict](../handoffs/C1-ENTRY.md): any open account cart, including an empty one, blocks guest cart adoption | EntryView v1.1 offers no view or release of that cart. No implicit merge or replacement. |
| 19 December 2026 | [Sign-out after a cart conflict](../handoffs/C1-ENTRY.md) disconnects the guest cart from the browser session | The cart is not deleted. The next person on the device does not receive it. |

The commercial plan remains authoritative for O1–O7. Xyrel alone approves expenditure, new access, credentials, external data transfer, provider and supplier commitments, pricing, policies, production or staging rollout, destructive changes and significant architecture deviations. Neither platform may grant itself new permissions. When blocked, state affected work, options, consequences and recommendation. Wait for an explicit answer before that action. Record decision, date, scope, rollback and any expiry. Never store credentials here.
