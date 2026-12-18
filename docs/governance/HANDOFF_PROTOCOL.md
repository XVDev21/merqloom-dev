# Task transfer v1

1. Before any task, correction, review or reassignment, tell Xyrel the finding, proposed scope and recipient. Ask and wait when [owner input](DECISION_REGISTER.md) is missing. Existing approval covers routine work within its limits.
2. The current lead records the transfer in [active work](ACTIVE_WORK.md) through the next approved documentation change. Between commits use the existing PR's dated handoff record or a shared local checkpoint under the Git common directory. Publish no secrets or private data. Announce the checkpoint location. Both platforms must read it before editing.
3. Verify the outgoing writer stopped, including background jobs. For a sudden quota stop inspect the actual branch, staged and unstaged diffs, untracked names, worktree and outstanding jobs. If release cannot be verified, have Xyrel confirm the previous writer is stopped. A stale timestamp is insufficient. Leave uncommitted work in place. No reset, stash, branch repoint, clean or worktree deletion to force a takeover.
4. Assign one writer per path. Record the exact starting SHA, approved file set and independent reviewer. Reserve migrations, shared types, routes, CI and dependencies separately. For an interrupted task explicitly transfer the existing worktree with its reviewed dirty inventory. Start a new task only from accepted main containing its contract. Never start another copy of the same work.
5. The receiver confirms branch, SHA, paths, tool access and next check back to the lead. Reproduce relevant evidence after changes. On conflicts, stop affected work. Notify Xyrel before review or handback.

## Checkpoint template

Use a new dated record for each transition. From a verified worktree, `git rev-parse --path-format=absolute --git-common-dir` identifies the shared Git directory. Local records go in its `merqloom-handoffs/` subdirectory. Use a unique UTC timestamp and task ID. They are local to this clone. For handoffs across machines, first reconcile with the shared repository and PR. If evidence conflicts, stop.

~~~text
UTC / task / status / reason for handoff
Current lead -> acting lead / authority and scope / outgoing writer stopped evidence
Outgoing writer -> incoming writer / model clearance / reviewer
Contract version / dependency / exact base and head / branch / absolute worktree / PR
Reserved paths / changed, staged and untracked names / running jobs
Checks actually run / revision / evidence / failures / untested cases
Decisions and exclusions / outstanding owner questions / rollback
Next safe action / acceptance criteria / receiver acknowledgment
~~~

Use the same template at each meaningful checkpoint and before quota exhaustion when possible. A local record never overrides a later owner instruction. The lead records final disposition and merge SHA in the repository.
