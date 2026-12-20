# C1-P2-O · One-command C1 transfer matrix runner

Base `8e55079f4e8ffe4835873f4850d9e72274a4db9e`. Author Claude Opus 5.5. Release C1-P2 v1 from Astra (20 December 2026).

The [C1-TRANSFER](C1-TRANSFER.md) interruption matrix lives in `scripts/c1-ownership.test.mjs`. Until now it needed a hand-built disposable runner. `scripts/c1-transfer-matrix-runner.mjs` runs the same matrix, unchanged, with one command. It needs only Node and the Docker CLI on the host.

```sh
node scripts/c1-transfer-matrix-runner.mjs
```

The last line is the result:

```
C1_MATRIX_RESULT PASS passed=26 expected=26 failed=0 cleanup=verified seconds=163
```

Exit codes:

| Code | Meaning |
| --- | --- |
| 0 | Every expected scenario passed and cleanup was verified |
| 1 | The run failed, or the scenario count differed, or cleanup was incomplete |
| 2 | Refused before creating anything |

## What it does

1. **Preflight, before any write.** Tracked files under `apps/backend` and `scripts` must match HEAD, because the runner tests HEAD only. The Docker daemon must answer.
   - It refuses if containers, networks or volumes labelled `merqloom.c1-matrix=<namespace>` already exist.
   - It refuses if a container or network with one of its names exists without that label.
   - Host `DATABASE_URL`, `MERQLOOM_C1_BINDING_DATABASE_URL` and `REDIS_URL` are ignored and reported. The runner never connects to a host database.
2. **Dependency image.** It builds the `dependencies` stage of the repository `Dockerfile` from `git archive HEAD` of the committed manifests, so Node 22.23.4 and pnpm 10.11.1 match the pinned versions. The image is tagged `merqloom-c1-matrix-deps:<manifest hash>` and labelled `merqloom.c1-matrix=deps`, and later runs reuse it.
3. **Disposable services.** An `--internal` network `<namespace>-net` with no published ports. Postgres 16 on tmpfs (512 MB limit), Redis 7 (128 MB) and a runner container (2.5 GB). Everything is labelled.
4. **Source.** `git archive HEAD` of `apps/backend`, `scripts`, `apps/storefront/package.json` and `tsconfig.json` is copied into the runner. Synthetic secrets are freshly generated per run and passed through a mode-600 env file, which is deleted afterwards.
5. **Database guard.** Inside the runner, it refuses if any `c1_buyer_binding_%` database already exists on the new server. It then creates `c1_buyer_binding_fresh`, sets `merqloom.c1_buyer_binding = 'enabled'`, and refuses unless the new database has no tables. The matrix test repeats its own database-name and marker checks.
6. **Migrate.** It disables the Admin UI in the container's copy of `medusa-config.ts` only, so the proof backend can start from source. It refuses if the expected config line has changed. Then it runs `medusa db:migrate`.
7. **Matrix.** `C1_TRANSFER_INTERRUPTION=matrix node --test --test-reporter=tap scripts/c1-ownership.test.mjs`. The test starts and kills its own backend inside the runner. The TAP output is saved to a fresh `c1-matrix-log-*` directory under the OS temp directory.
8. **Result.** PASS needs all of these:
   - exit status 0
   - the parent test reported ok
   - no failing scenario
   - exactly `--expect` passing scenarios (default 26). Skipped or TODO subtests count as neither.
9. **Cleanup, always.** Each run also carries a random `merqloom.c1-matrix-run=<id>` label. Cleanup removes only resources with that run label (containers with their anonymous volumes, the network, any labelled volumes), so a second run in the same namespace can never remove the first one's resources. It then lists again and reports `cleanup=verified` or `INCOMPLETE`. Cleanup gets its own budget even after a timeout. Image build, database, migration and matrix steps run asynchronously, so SIGINT and SIGTERM stop the active step and trigger the same cleanup (exit 130). The dependency image is kept as a build cache.

## Options

| Option | Default | Use |
| --- | --- | --- |
| `--namespace` | `c1p2-opus` | Resource prefix and label. Must match `c1…-…`, letters, digits and hyphens. |
| `--expect` | `26` | Exact number of passing scenarios required. |
| `--timeout` | `1500` | Total seconds (60–3600). Every step is bounded by what remains. |
| `--fail-after` | none | Test hook: fail on purpose after `preflight`, `image`, `network`, `services`, `source`, `database`, `migrate` or `matrix`, to verify cleanup. |

## Verification on 20 December 2026

All of these ran on the C1-P2-O worktree at base 8e55079, with Docker Desktop on the owner host. Host Node v22.22.1 runs only the orchestration. The tests themselves ran on the pinned Node 22.23.4 inside the runner.

| Check | Command | Result |
| --- | --- | --- |
| Wrong target | An unlabelled network `c1p2-opus-net` was created by hand, then the runner was started | `refused: Network c1p2-opus-net exists without this run's label`, exit 2, nothing created |
| Invalid namespace | `--namespace 'bad;rm'` | refused, exit 2 |
| Injected failure | `--fail-after services` | FAIL, exit 1, `cleanup verified`, 0 labelled containers or networks |
| Time bound | `--timeout 60` | stopped at 60 s during the matrix, FAIL, cleanup verified (repeated after giving cleanup its own budget) |
| Count bound | `--expect 27` | FAIL `passed=26 expected=27`, exit 1, cleanup verified |
| Full pass | no options | `PASS passed=26 expected=26 failed=0 cleanup=verified`, about 160 s (heads 57e083e and e732195) |
| SIGTERM | `kill -TERM` 45 s into the run | `received SIGTERM; cleaning up`, cleanup verified, exit 130 |
| Second run | the runner started again in the same namespace while a run was active | refused before any write; the first run went on to PASS |
| Tally | a TAP sample with `# SKIP` and `# TODO` subtests | counted as neither pass nor fail |

After Sonnet's cross-review of 57e083e, three things were fixed in e732195:
- signal handlers could not run during synchronous child processes
- cleanup used the shared namespace label
- skipped subtests were counted as passes

## Limits

- The runner tests committed HEAD, not uncommitted edits. It does not run the original binding suite, or the upgrade, combined-profile or default-off profiles from C1-TRANSFER.
- Docker resources are the only thing it cleans. A temp log directory is left for inspection.
- The time limit ends Docker CLI calls. A test process still running inside the runner stops when its container is removed during cleanup.
- Short Docker and git calls (preflight, listing, copy) are still synchronous, so a signal waits for them, which takes seconds.
- The dependency image (about 2.4 GB) stays as a cache. Remove it with `docker image rm $(docker image ls -q --filter label=merqloom.c1-matrix=deps)`.
- Hosted CI does not run this script. Adding it to CI is a separate, owner-gated change.
- Runtime is about 3 minutes, plus the one-time image build. It assumes Docker Hub access for `postgres:16-alpine` and `redis:7-alpine` on the first run.

Rollback: withhold or revert this PR. It changes no product, backend, migration, CI or package file.
