# Merqloom succession v1 · 19 December 2026, Manila

Xyrel authorized cross-platform continuity. This supersedes the Claude standby and review-only leadership limits in earlier plans, while preserving historical acceptance and task boundaries. Use [session recovery](SESSION_RECOVERY.md) and the [current work record](ACTIVE_WORK.md). No active assignment changes simply because another model is available.

| Responsibility | Normal owner | Backup |
| --- | --- | --- |
| Architecture, design direction, dispatch, acceptance and authorized merges | Astra | Opus as recorded acting lead |
| Commerce, API and persistence | Opus, from 20 December 2026 | Sol (reserve). Sonnet only within a recorded scoped backend qualification |
| Released UI and browser specs | Sonnet | Sol or Astra with independent review |
| Independent review | Opus or Sol for Astra. Astra for Opus, Sonnet and Sol, with an Opus–Sonnet cross-review of each other's heads | Qualified non-author. Hold if none available |
| Commercial terms, provider access, production and budget | Xyrel | No delegate |

## Update · 20 December 2026

Xyrel approved the C1-P2 roles recorded in Astra's release and the [decision register](DECISION_REGISTER.md):
- Astra orchestrates, releases, reviews and accepts.
- Opus is the primary backend engineer and the successor.
- Sonnet is the primary frontend and browser engineer.
- Sol is reserve.

Sol's earlier releases and acceptances remain historical records.

Astra's standing conditional release, given on Xyrel's instruction, lets Opus assume acting lead on confirmed Codex quota exhaustion without further permission from Astra. It is never inferred from silence, elapsed time or an unreachable session. Before any dispatch, Opus:
- verifies that conflicting work has stopped
- records the takeover time in UTC, the exact reservations and the scope
- holds merges for independent acceptance, four green checks and Xyrel's approval
- pauses for outstanding owner decisions
- records a handback before Astra resumes

Each PR still needs a non-author review and Xyrel's approval.

## Succession rules

Only one lead can issue assignments or merge. Astra leads by default. When Codex is unavailable, Opus may assume acting lead after a recorded release by Astra or explicit takeover instruction from Xyrel and confirmation that conflicting work has stopped. Record scope, effective time and current reservations using the [handoff protocol](HANDOFF_PROTOCOL.md). Opus may make routine technical decisions, assign qualified agents, independently review and merge approved roadmap work under the same gates. Claude unavailability uses the same process in reverse. A returning lead reads the latest checkpoint before reclaiming authority. No takeover by silence or elapsed time.

[Earlier qualification](../verification/C0-READINESS.md) applies to Opus 5.5 review and Sonnet 5.5 isolated interface work. Before Sonnet takes backend work, the lead assigns a disposable exercise on a synthetic service with duplicate requests, authorization denial, interrupted recovery and preserved records. Record exact model, commands, failures, results and independent acceptance for the specific scope in the active record. No backend writes before that clearance outside the exercise. Model changes require fresh role verification. Missing tooling narrows available actions.

A lead who authored substantive work must obtain independent approval of that exact head before merging. No author accepts their own change. Never bypass repository protections. No lead may override [owner decisions](DECISION_REGISTER.md).
