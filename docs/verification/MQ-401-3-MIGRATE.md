# MQ-401-3-S · One-shot migrate target (G-W6-1)

**Status:** proven on a disposable stack at `142afbd`. Open for review; Xyrel approves the merge.
**Contract:** [MQ-401-3-RECOVERY.md](../handoffs/MQ-401-3-RECOVERY.md), row G-W6-1. **Base:** main `c27c068`.
**Changed:** `Dockerfile` (one new target), `scripts/mq401-3-migrate.mjs`, this note. No source, manifest, lockfile, entrypoint or existing target changed.

## What was added

```dockerfile
FROM backend-runtime AS backend-migrate
CMD ["node", "../../node_modules/@medusajs/cli/cli.js", "db:migrate"]
```

- It sits between `backend-runtime` and `storefront-runtime`, so the last stage (the default target of a plain `docker build`) is still `storefront-runtime`.
- It starts from `backend-runtime`, which is built from the `build` stage. It therefore holds exactly the same layers, runs as `node` in `/workspace/apps/backend/.medusa/server`, and has the same entrypoint. Only the command differs. The migrations it applies are the ones in the code the backend then runs.
- Nothing migrates on start. `backend-runtime` is unchanged, and no stage has an `ENTRYPOINT`.
- A deployment runs the target once, waits for exit 0, then starts the backend:

```
docker run --rm --env-file <backend env> <image built with --target backend-migrate>
docker run ... <image built with --target backend-runtime>
```

  The proof gave the migrate container the same environment file as the backend (database URL, Redis URL, two secrets, three CORS origins). A smaller environment was not tried.

## Proof

`node scripts/mq401-3-migrate.mjs` (host side; the exact inputs are the HEAD it prints).

1. Refuses a dirty tree, checks that `c27c068` is an ancestor, checks the Dockerfile contract (below).
2. Takes the shared `c5-heavy.lock` (atomic `mkdir`), builds both images from one `git archive HEAD`, never from the preview checkout:
   `git archive HEAD | docker build --target backend-migrate --label merqloom.mq401-3=<id> -t mq401-3-<id>:migrate -`, and the same with `--target backend-runtime`.
3. Creates an `--internal` network `mq401-3-<id>-net` with no published port, a tmpfs `postgres:16-alpine` and `redis:7-alpine` (`--pull never`, both already local), and an env file of random synthetic secrets (mode 0600, removed afterwards).
4. Fresh database, `migrate` twice, then `backend-runtime` on that database.
5. Writes `mq401-3-results-<id>/migrate.json` next to the handoff records, removes every container, network and image by label, and verifies that none remain.

### Final run (HEAD `142afbd`, one archive, sha256 `48390fc8…d44cc`)

| Step | Result |
| --- | --- |
| Images | both built; `backend-migrate` and `backend-runtime` share every layer; migrate runs as `node`, same workdir and entrypoint; runtime CMD does not contain `db:migrate` |
| Fresh database | 0 tables |
| migrate, first run | exit 0 in 10.6 s; 158 tables; 3 migration tables (`mikro_orm_migrations`, `script_migrations`, `link_module_migrations`) holding 223 rows |
| migrate, second run | exit 0 in 8.4 s; log shows no migration ran |
| Second run changed anything? | No. Schema dump, object identity (oid of every relation, constraint and trigger), per-table row count and checksum, and the migration tables are all equal before and after |
| Start does not migrate | `backend-runtime` on an empty database exits with code 1 (`relation "tax_provider" does not exist`, `relation "payment_provider" does not exist`) and leaves 0 tables |
| `backend-runtime` on the migrated database | `/health` answers **200**; the schema after the start equals the schema before it |
| Secrets | none of the generated secrets appears in the proof output or the results |
| Cleanup | 0 containers, networks and images left with the label; the lock was released |

`/health` was probed from inside the backend container (`fetch('http://127.0.0.1:9000/health')`), because the network is internal and nothing is published.

### Controls (each must fail when it should)

- **Dockerfile, red first.** At `c27c068` plus the proof script, `--static` reported `no backend-migrate target`, and `docker build --target backend-migrate` failed with `target stage "backend-migrate" could not be found`. Both went green with the target.
- **Dockerfile contract, 7 edits each reported** by `--static`: migrate from `build`, extra argument on the command, an `ENTRYPOINT` in the target, an auto-migrating runtime CMD, a changed existing stage, the target moved to the end, the target removed.
- **Comparison, 3 controls.** Two snapshots of the same untouched database are equal. A copy with one migration record deleted is reported as `tables differ, migrations differ`. A copy with one table added is reported as `schema differ, objects differ, tables differ`.

### What the earlier runs showed

Seven proof runs failed before the first pass. Every failure was in the proof tool, none in the migrate:

1. `run()` kept only the last 60 KB of output, so the schema dump was cut to its tail. The added-table control exposed it. The dump is now kept whole and the proof fails if it lacks the dump header and footer.
2. Newer `pg_dump` writes a random `\restrict` / `\unrestrict` token into each dump, so two dumps of an untouched database differed. Those two lines are dropped.
3. Comparing by oid was added so an object dropped and recreated cannot pass as unchanged.

## Limits

- **Default module set only.** The proof migrates the configuration that has no proof flag set. The flag-gated modules (buyer binding, presentation, publication, quote, supplier review, payment proof) are not loaded, so their migrations are not exercised here. Those are disposable-database proofs by design.
- **One migrate at a time.** Two concurrent migrate containers were not tried. A deployment must run one.
- **From empty to head, and head to head.** An older schema moving to a newer one is the skew run (`MQ-401-3-SKEW.md`), not this note.
- **Network at build time only.** The two image builds install from the lockfile through the public registry (same as the Compose job and the earlier runners). Every container runs on the internal network. The Docker build cache is not pruned: it is shared with other builds, and only labelled images are removed.
- **The Compose job does not build the new target.** `.github/workflows/compose.yml` builds `backend-runtime` and `storefront-runtime`. Foundation and Compose passing on this PR therefore say the existing targets still build; they do not exercise `backend-migrate`. The proof here is the evidence for the target. Adding a `--target backend-migrate` build to that workflow is a one-line follow-up outside the reserved paths.
- **Not run:** the full test suite (not allowed on the owner host), the C6, MQ-401 and MQ-302 runners, a browser, any staging or deployment. The migrate banner prints Medusa's telemetry notice; `MEDUSA_DISABLE_TELEMETRY` is set in the image and the network is internal.
- The proof ran with other containers present on the host (4), at a load of about 2 to 5.

## Rollback

Revert the PR. That removes the `backend-migrate` stage, the proof script and this note, and changes no running system and no existing target. Any database a deployment already migrated keeps its schema; there is no down-migration, as the contract states.
