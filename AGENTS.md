# Merqloom development

## Continuity · 19–20 December 2026

Read [session recovery](docs/governance/SESSION_RECOVERY.md), [roles](docs/governance/AGENT_ROLES.md) and [active work](docs/governance/ACTIVE_WORK.md) before taking over. The roles below describe normal operation. During recorded succession only, acting Opus assumes Astra’s scoped leadership and authorized merge responsibilities. Preserve independent acceptance and all owner gates. Update Xyrel before each handoff.

Consult adaptive-code-verification for every task, including read-only research and documentation. Respect read-only scope, coordinate applicable Superpowers workflows, and report executed evidence. Use commerce-conversion-strategy for buyer decisions and claims, design-taste-frontend for composition, and design-motion-principles for interaction feedback. Use playwright-cli for browser journeys. Read the installed manuals before applying them.

Astra owns product direction, architecture, creative direction, task release, technical and visual acceptance, and authorized merges. The assigned implementer (from 20 December 2026, Opus for backend and Sonnet for frontend and browser work, with Sol as reserve) verifies the exact pushed head and leaves PRs open for Astra. Terra takes bounded assignments from Astra when needed. Astra assigns one writer per task in its reserved worktree. The shared checkout at `/home/vonspc/merqloom-dev` is reserved for owner review on accepted main. Start each READY task at the verified main commit containing its published handoff. Astra reviews the submitted revision and its Foundation and Compose checks and records acceptance. A qualified non-author (Opus or Sol) independently reviews substantial Astra-authored implementation before acceptance. Astra and the other Claude engineer review Opus's and Sonnet's work. Earlier approvals remain historical records.

Use the existing Docker Desktop `merqloom-dev` Compose project for owner review at `http://localhost:18000`. Astra coordinates any approved restoration against the verified preview configuration, with a separate decision for migrations or data changes. Use hosted CI or unexposed container-internal endpoints for write-producing verification. Keep the existing published ports.

Review the PRD, ADRs, task ledger and local runbook first. Record checks, screenshots, exact SHA, CI and outstanding defects. Keep credentials, merchant data and private research outside Git. Astra's acceptance records and Sol's implementation handoffs through MQ-102 document the previous workflow.

For public-facing work and future frontend handoffs, follow the [public experience brief](docs/design/PUBLIC_EXPERIENCE.md) and use the [claims register](docs/conversion/CLAIMS_REGISTER.md) to verify copy. Use the [approved product direction](docs/design/merchant-pilot/PRODUCT_DIRECTION.md) for future work. Merchant activation starts with assisted provisioning. Keep the working sample available during transition. Consult ui-ux-pro-max for interface work. Keep development tracking in the repository and disclose simulations at the point of decision.

## Commercial pilot working agreement · 17 December 2026

Read the [C0 plan and decision register](docs/roadmap/COMMERCIAL_PILOT.md), [commercial contract](docs/decisions/ADR-008-commercial-pilot.md) and [canonical ledger](docs/roadmap/TASKS.md) before accepting an assignment. These rules govern subsequent pilot work. Historical demo approvals stay scoped to the demo.

- Keep the shared checkout on accepted main for owner review. Use a clean, separate Git worktree and branch per implementation task at its verified handoff SHA. Check the remote base, branch availability, worktrees and local changes first. Preserve other writers' work.
- Astra owns contracts, fixtures, route integration, design, task release, acceptance and authorized merges.
- From 20 December 2026, with Xyrel's approval, Claude Opus is the primary backend engineer and conditional successor (see the [roles](docs/governance/AGENT_ROLES.md)). Qualified Claude Sonnet is the primary frontend and browser engineer.
- Sol is reserve and may independently review. Opus and Sonnet cross-review each other's heads, and Astra reviews independently.
- Each model requires individual recorded clearance. Terra is available for bounded assignments. Earlier assignments, in which Sol implemented commerce and Opus reviewed read-only, remain historical records.
- Before concurrent edits, publish one writer, named reviewer, base, branch, worktree, exact paths, dependency, contract version, tests, stop conditions and rollback per task. Reserve shared routes, public types, global styles, manifests, lockfile, migrations, CI and shared tests individually. A model switch grants no extra authority. For a collision or changed contract pause affected edits, report it to Astra and rebase on the newly accepted contract.
- Isolate Compose projects, networks, volumes, ports, databases, Redis and synthetic env files. Existing compose.yaml binds fixed ports. Use unpublished test endpoints or approved CI. Stagger large builds. Never reuse retained secrets or store data for practice.
- Submit open PRs with the actual SHA, scope, checks, screenshots when relevant, limitations and next owner. Merge contract first, producer next, then verified consumer and integration. Recheck combined behavior. Remove a temporary worktree only after verified merge and clean status.
- All agents pause the affected work on conflicting instructions or an outstanding owner decision. Ask Xyrel through the current lead for missing commercial terms or any change in access, cost, data exposure, provider or supplier obligations, or deployment scope. Await a recorded answer. Keep independent approved work moving. No secrets in chat, work orders or Git.

## Engineering standards

- Keep changes focused and readable. Use the simplest supported approach and check the project's pinned framework and existing helpers first. Use descriptive names and remove unused declarations, unnecessary state and repeated work in changed paths. Share business rules when callers need the same behavior. Keep unrelated cleanup in its own change.
- Prefer existing dependencies and tools. For an addition, explain the need, why the existing toolchain falls short, and the maintenance and security cost. Verify runtime, build and test callers before removing a dependency.
- Validate and authorize at each trust boundary. Bound input size, batch size and retries where applicable. Preserve Medusa's authority over commerce transactions. For writes that can repeat or fail partway, use a stable idempotency key with a database constraint where needed, and use transactional writes or documented compensation. Bring changes to commerce ownership or recovery semantics to Astra.
- Reproduce a regression before correcting it and verify the smallest case that would fail without the fix. Run focused checks during implementation and the relevant acceptance gate on the final revision. Reuse evidence when the code, inputs and runtime still match.
- Measure before optimizing. Record the workload, before and after results, and correctness checks for performance changes. Use synthetic data in a [verified disposable environment](docs/architecture/LOCAL_ENVIRONMENT.md#disposable-integration-verification) for load or order-creating checks.

## TIME-AWARE ENGINEERING

- Record the actual task start time and timezone.
- Measure elapsed wall-clock time using runtime tools rather than estimating from token usage.
- Check elapsed time after builds, tests, and major implementation steps.
- Provide a concise progress checkpoint every 15–20 minutes where supported.
- After repeated failures, reassess the approach instead of repeating the same action indefinitely.
- Respect agreed task budgets. If a budget is reached, preserve the work and report completed items, blockers and next steps.
- Report measured duration separately from estimated remaining effort.
- Never skip essential verification merely to meet a deadline.