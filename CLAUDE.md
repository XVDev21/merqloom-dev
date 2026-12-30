# Merqloom Claude Code entry

Read [AGENTS.md](AGENTS.md) first. It is canonical. Consult [C0 readiness and skill inventory](docs/verification/C0-READINESS.md) and the [task ledger](docs/roadmap/TASKS.md). Confirm your model, role, exact assignment, paths, approved base and contract. Stop at missing owner input and report it through the current lead.

Roles from 20 December 2026: Opus is the primary backend engineer and the conditional successor. Sonnet is the primary frontend and browser engineer. Astra releases, reviews and accepts. Sol is reserve ([roles](docs/governance/AGENT_ROLES.md)). Use the assigned isolated workspace. Only recorded acting Opus may merge under [succession v1](docs/governance/AGENT_ROLES.md). Sonnet needs explicit backend qualification before any backend takeover. No task grants authority to deploy, access credentials, change global settings, connect providers or spend money. Report the executed checks and any gaps. Never copy a skill or hook without the recorded permission and manifest.

Begin with [session recovery](docs/governance/SESSION_RECOVERY.md). Read [active work](docs/governance/ACTIVE_WORK.md) and [handoff protocol](docs/governance/HANDOFF_PROTOCOL.md). Verify the local skill inventory and tools before accepting work. Announce each proposed handoff to Xyrel first.

## TIME-AWARE ENGINEERING

- Record the actual task start time and timezone.
- Measure elapsed wall-clock time using runtime tools rather than estimating from token usage.
- Check elapsed time after builds, tests, and major implementation steps.
- Provide a concise progress checkpoint every 15–20 minutes where supported.
- After repeated failures, reassess the approach instead of repeating the same action indefinitely.
- Respect agreed task budgets. If a budget is reached, preserve the work and report completed items, blockers and next steps.
- Report measured duration separately from estimated remaining effort.
- Never skip essential verification merely to meet a deadline.