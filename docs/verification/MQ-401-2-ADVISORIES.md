# MQ-401-2 · Advisory check, fixes and proof

Lane MQ-401-2-T. Contract: [MQ-401-2-DEPENDENCIES.md](../handoffs/MQ-401-2-DEPENDENCIES.md). Base `b9463ec` (includes the MQ-401-2-S removals).

## Result

The 28 alerts open on 25 December 2026: 2 cleared by S's removals (#14, #46), 25 cleared here, 1 residual (#49).

**Residual #49, `cron-parser@4.9.0` (medium, GHSA-r9w7-75q6-r884, heap exhaustion in `CronExpressionParser.parse()`).** `node-schedule`, under `@medusajs/medusa`, asks for `^4.2.0` in every published release, and the fix is major 5.

## Check

```
node scripts/mq401-2-advisories.mjs                 # offline; exit 1 on an open finding or a stale residual
node --test scripts/mq401-2-advisories.test.mjs
```

[MQ-401-2-advisories.json](MQ-401-2-advisories.json) pins the 28 alerts. The check compares every locked version with them. It does not learn about advisories published later, and no CI job runs it.

Red first on `b6a8e88`: 30 findings from 28 alerts (#38 and #47 each matched two locked versions). On the final lockfile: 0 open, 1 residual, 0 stale; 6 tests pass.

Separately, every one of the 1397 locked versions was queried against the GitHub advisory database (reviewed advisories, withdrawn ones excluded). The only hit is the residual.

## Overrides (root `package.json`)

| Selector | Value | Replaces | Who held the old version |
| --- | --- | --- | --- |
| `ajv@>=8.0.0 <8.18.0` | 8.18.0 | 8.13.0 | `@rushstack/node-core-library` (`~8.13.0`) |
| `glob@>=14.0.0 <14.0.6` | 14.0.6 | 14.0.2 | exact pin in `@medusajs/cli`, `@medusajs/framework`, `@medusajs/admin-bundler` 2.23.0 |
| `dompurify@>=3.0.0 <3.5.0` | 3.5.0 | 3.4.17 | exact pin in `@medusajs/cloud@2.23.0` |
| `semver@>=7.0.0 <7.8.6` | 7.8.6 | 7.5.4 | `@rushstack/node-core-library` (`~7.5.4`) |

All stay within the parent's major. An override applies to every range that overlaps its selector and sets an exact version, so these four packages do not move past the pinned version on a later refresh. A later advisory on one of them, or a Medusa upgrade that asks for more, means editing or removing the entry.

## Lockfile refresh (no override left behind)

| Package | From → to | Alerts |
| --- | --- | --- |
| `axios` | 1.20.0 → 1.22.0 | #50, #52 |
| `brace-expansion` | 1.1.18 → 1.1.21 | #17 |
| `cross-spawn` | 7.0.6 → 7.1.1 | #35, #42, #43 |
| `follow-redirects` | 1.16.0 → 1.16.3 | #19, #20, #26 |
| `js-yaml` | 4.3.1 → 4.3.2 | #13 |
| `postcss-selector-parser` | 6.1.4 → 6.1.6 | #24, #51 |
| `protobufjs` | 7.6.5 → 7.6.6 | #44, #45 |
| `source-map-js` (under `postcss@8.5.26`) | 1.2.1 → 1.3.0, already locked | #18 |
| `minimatch` 10 | gone: `@typescript-eslint/*` 8.72.0 → 8.77.0, already locked | #27, #38 |
| `minimatch` 11 | 11.0.4 → 11.0.23, already locked, through `glob@14.0.6` | #36, #37, #38 |

The other fixes: #10 (`ajv`), #34 and #48 (`glob`), #40 and #41 (`dompurify`), #47 (`semver`).

**Method.** In a disposable `node:22.23.4` container with pnpm 10.11.1 and the public registry: a control run of `pnpm install --lockfile-only --ignore-scripts` on unchanged manifests (no drift); a run with the four overrides plus temporary exact pins for the refreshed packages; a run with the four overrides only; a re-run (stable). The temporary pins are not in the repository.

**Lockfile change.** 1415 → 1397 packages. The 11 added versions are the seven refreshed ones in the table above that were not already locked, three override targets (`ajv`, `dompurify`, `glob`; `semver` 7.8.6 was already locked) and `fast-uri@3.1.9`, which `ajv@8.18.0` needs. Beyond the targets, `graceful-fs@4.2.11` merged into the already locked 4.2.12. `axios@1.22.0` no longer depends on `proxy-from-env`, and `postcss-selector-parser@6.1.6` no longer depends on `cssesc`. None of the added versions has an advisory or is deprecated; only `protobufjs` has an install script, which pnpm does not run here (`onlyBuiltDependencies`).

## Proof

All at `fb2eb6e`, the commit that changes the overrides and the lockfile. Later commits add only this note.

| Run | Result |
| --- | --- |
| Frozen install | `pnpm install --frozen-lockfile`, lifecycle scripts on, inside each runner's image build: passed |
| `node scripts/c6-runner.mjs` | Exit 0: C4-0 and C5b-0 regressions, lint (0 errors; 6 warnings, as before), typecheck, `medusa build`, `next build`, API groups, browser rehearsal (journeys 9, states 9, stock 1, restart 1, late 2, fail 2, off 1; no failures). Leak checks 102, 36 and 57 markers, none found. Cleanup verified |
| `node scripts/mq401-runner.mjs` | Exit 0: limits, headers, restore, performance. Leak check: 32 markers, none found. Cleanup verified |
| `node scripts/mq401-runner.mjs --red` | Exit 0: limits and headers fail when the recorded gaps are ignored. Cleanup verified |
| `docker build --target build` from `HEAD` | Exit 0. The Admin bundle is present (`index.html` and its assets); the installed `ajv` 8, `glob` 14, `dompurify` and `semver` 7 are the override values |

Screenshots against the C6 run on PR #159 (same app code, before the overrides): 74 of 104 byte-identical. The other 30 are `state/merchant-*`, and a pixel comparison of all 30 finds differences only in one or two text lines 9 to 12 pixels high, where the observation and import times are.

Neither override broke a build or a run, so none became a residual.

## Rollback

Revert the pull request: root `package.json` overrides, the lockfile, the check, its table and this note. S's removals roll back separately.
