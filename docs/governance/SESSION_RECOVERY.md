# Resume Merqloom

Use this prompt in the available lead's thread.

> Resume Merqloom under succession v1. Read AGENTS.md, the active work record and latest checkpoint. Verify actual ownership, worktrees, GitHub state and permissions. Report discrepancies and proposed next action before any handoff. Preserve unfinished work and respect all holds.

Read [roles](AGENT_ROLES.md), [handoff protocol](HANDOFF_PROTOCOL.md), [active work](ACTIVE_WORK.md), [decisions](DECISION_REGISTER.md), [standards](ENGINEERING_STANDARDS.md) and [verification](VERIFICATION_MATRIX.md). Claude also reads [its entry](../../CLAUDE.md). Do not infer state from old chat summaries. There is no automatic quota detector or cross-platform conversation sync.

Run read-only discovery from the physical repository. Inspect the target worktree separately.

~~~sh
git status --short --branch
git worktree list --porcelain
git rev-parse HEAD
git ls-remote origin refs/heads/main
git rev-parse --path-format=absolute --git-common-dir
gh pr list --state open
~~~

Inspect the common directory's merqloom-handoffs records, relevant PR history, head, base, checks and uncommitted changes. If the assigned branch predates these files, read governance from verified main with `git show main:docs/governance/ACTIVE_WORK.md` without switching branches. Compare current remote head before relying on local main. Missing GitHub access means no merge or release based on stale data.

- Codex unavailable and Claude available — Opus reconciles lead authority. Sonnet continues only released work within qualification.
- Claude unavailable — Astra reconciles outstanding Claude work and routes implementation to Sol where qualified.
- Both return — the recorded acting lead stays in control until explicit handback. The acting lead records the handback to Astra after confirming conflicting work stopped. If the acting lead is unavailable, Xyrel can explicitly authorize handback after that same check. Summarize changes, failed checks and next owner before resuming.
- Both unavailable or no independent reviewer — retain work and wait. No unattended merge or automatic provider switch.
