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

The tracking table for every override (ADR-009 item 4). Reviewed weekly: open alerts, overrides due for removal, and this table.

| Selector (package and range) | Value | Replaces | Advisory IDs | Reason | Date added | Removal condition |
| --- | --- | --- | --- | --- | --- | --- |
| `ajv@>=8.0.0 <8.18.0` | 8.18.0 | 8.13.0 | GHSA-2g4f-4pwh-qvx6 (CVE-2025-69873) | `@rushstack/node-core-library` asks for `~8.13.0` | 2026-12-25 | `@rushstack/node-core-library` accepts ajv 8.18.0 or later |
| `glob@>=14.0.0 <14.0.6` | 14.0.6 | 14.0.2 | GHSA-c6wh-w8c3-cv3g (CVE-2026-144291); GHSA-qxr8-q827-836c (CVE-2026-137196) | exact pin in `@medusajs/cli`, `@medusajs/framework`, `@medusajs/admin-bundler` 2.23.0 | 2026-12-25 | those Medusa packages publish a release that takes glob 14.0.6 or later |
| `dompurify@>=3.0.0 <3.5.0` | 3.5.0 | 3.4.17 | GHSA-qm7q-q8h9-jg8q (CVE-2026-140391); GHSA-hrxw-jjj6-2g2j (CVE-2026-144292) | exact pin in `@medusajs/cloud` 2.23.0 | 2026-12-25 | `@medusajs/cloud` stops pinning dompurify 3.4.17 |
| `semver@>=7.0.0 <7.8.6` | 7.8.6 | 7.5.4 | GHSA-rfgr-cjwv-66j6 (CVE-2026-137201) | `@rushstack/node-core-library` asks for `~7.5.4` | 2026-12-25 | `@rushstack/node-core-library` accepts semver 7.8.6 or later |
| `tar@<8.2.2` (ADR-009 item 3) | 8.2.2 | 8.2.1 | 23 GHSA alerts closed on merge of PR 218 (`GHSA-25mm-r35j-6hgm` to `GHSA-5vw7-xqq4-x9hg`, alerts #53 to #75); in this step, `GHSA-2h56-6pjq-xv8m` (#79), `GHSA-qxp6-2fh7-hvwj` (#80), `GHSA-4fq2-59rh-c7cw` (#81), `GHSA-q375-c72j-q2hj` (#82); fix-by 8.2.1 clears all of them; `GHSA-h4px-73qx-fmc4` (#86, low, Windows-only, fix-by 8.2.2) | `@mapbox/node-pre-gyp` 2.0.3 unpacks prebuilt native binaries at install time; it is reached only through `@vercel/nft` 1.11.23 and `@medusajs/bundler` 2.25.1 | 2027-01-01 | `@mapbox/node-pre-gyp` declares tar 8.2.1 or later in its own range, or stops depending on tar; recheck monthly |
| `js-yaml@>=4.0.0 <4.3.3` | 4.3.3 | 4.3.2 | GHSA-2xrw-5p2q-h55j (alert #83, high) | `@eslint/eslintrc` 3.3.6 declares `^4.3.0`, so 4.3.3 is inside its range (in-range) | 2027-01-01 | `@eslint/eslintrc` locks a js-yaml that is 4.3.3 or later without this override |
| `minimatch@>=11.0.0 <11.0.25` | 11.0.25 | 11.0.23 | GHSA-p9q2-3w37-w9wr (alert #76, medium) | `glob@14.0.6` and `glob@14.0.9` declare `^11.0.5` and `^11.0.8`, so 11.0.25 is inside their ranges (in-range). The selector is bounded to 11.x, so the `minimatch@3.1.5` that eslint uses is not changed | 2027-01-01 | `glob` 14 locks minimatch 11.0.25 or later without this override |

All four older overrides stay within the parent's major. The tar override is a major bump (7 to 8) and sits outside `@mapbox/node-pre-gyp`'s declared range (`^7.4.0`). See the tar trial below. The js-yaml and minimatch overrides are in-range, as listed. `glob` has no in-range fix and is not overridden (see the advisories section below).

## Tar override trial (ADR-009 item 3)

`tar@8.1.4` (first step, now moved to 8.2.1 below) replaces `tar@7.5.24`, which only `@mapbox/node-pre-gyp@2.0.3` used. The lockfile diff touches only tar and its dependencies: `@isaacs/fs-minipass`, `chownr`, `minizlib` and `yallist`, which tar 8 does not need, leave the lockfile; the one reference from node-pre-gyp moves to 8.1.4.

- Range. node-pre-gyp declares `tar` `^7.4.0`. The override takes it outside that range, so the override is what makes it work, not the declared range. Runtime check, in the built image with no network: node-pre-gyp loads and reports its version; `tar` resolved under node-pre-gyp is 8.1.4; a gzip archive is written and read back with that tar, and the text round-trips.
- Engines. tar 8.1.4 declares `node >=22`. The project pins Node 22.23.4, so this holds. A host on Node below 22 would see an engine mismatch.
- Who reaches node-pre-gyp: only `@vercel/nft` 1.11.23, which `@medusajs/bundler` 2.25.1 depends on. No other locked package depends on node-pre-gyp.
- Proof: regeneration with pnpm 10.11.1 on unchanged manifests gave no drift; the frozen dependencies target installs with lifecycle scripts; the full `build` target (backend and storefront builds) succeeds; the offline set in that image is 1347 passed, 0 failed, 42 skipped; backend and storefront `tsc` exit 0.
- Alerts. The 23 tar alerts close on the next Dependabot scan after merge. Until then they stay open. After merge, 4 alerts remain: glob #77 and #78, minimatch #76 (`GHSA-p9q2-3w37-w9wr`, fix-by 11.0.25), cron-parser #49 (fix-by 5.10.1, a major). The minimatch and cron-parser overrides are not in this change.
- The check `scripts/mq401-2-advisories.mjs` pins the 28 alerts of the MQ-401-2 note. It does not cover the tar alerts.

## Advisories 2: tar 8.2.1, js-yaml, minimatch; glob not overridden (branch chore/advisories-2-q)

Alerts after the tar trial merged (read-only `gh api`, 11 open): tar #79 to #82 (against tar 8.1.4 itself), js-yaml #83, glob #77, #78, #84, #85, minimatch #76, cron-parser #49.

- tar. `tar@<8.2.1` is set to 8.2.1. npm (read-only): `tar@8.2.1` exists and declares `node >=22`, as 8.1.4 did. 8.2.1 is the lowest version that clears #79 to #82 (their fix-by versions are 8.1.6, 8.1.5, 8.1.9 and 8.2.1). Range: as in the tar trial above, `@mapbox/node-pre-gyp` declares `^7.4.0`, so the override is still outside its range.
- js-yaml. `@eslint/eslintrc` 3.3.6 declares `^4.3.0`. Override `js-yaml@>=4.0.0 <4.3.3` to 4.3.3: in-range, with no change to any other package.
- minimatch. `glob` 14.0.6 and 14.0.9 declare `^11.0.5` and `^11.0.8`. Override `minimatch@>=11.0.0 <11.0.25` to 11.0.25: in-range. The selector is bounded to 11.x; an earlier draft with an unbounded `<11.0.25` also changed `minimatch@3.1.5`, which eslint uses, and was corrected before the commit.
- glob. Not overridden; out of range in both directions. Alert #85 (GHSA-w4g8-mp59-hhc3) is vulnerable below 15.0.14, and every 14.x is below it, so no 14.x release fixes it. Alert #84 (GHSA-ph72-6qx5-m2gq) is fixed only in 15.0.5 or later. Alerts #77 and #78 need 14.0.8 and 14.0.9. The consumers are exact pins at 14.0.6 in `@medusajs/cli`, `@medusajs/framework` and `@medusajs/admin-bundler` 2.25.1, and `^14.0.7` in `@vercel/nft` 1.11.23. Fixing them means overriding exact Medusa pins, and #84 and #85 need a 15.x major that no consumer declares. Lead decision (Opus, 1 Jan 2027): glob #77, #78, #84 and #85 are accepted residuals. Overriding Medusa's exact 14.0.6 pins goes against the Medusa-native rule, and #84 and #85 need a 15.x major that nothing declares. Removal condition: when Medusa ships a patched glob, re-run the trial.
- cron-parser #49. Unchanged: the `4.9.0` copy is a residual from `node-schedule` (see the check output below).
- Proof (in this worktree, this change): the lockfile diff is only tar 8.1.4 → 8.2.1, js-yaml 4.3.2 → 4.3.3 and minimatch 11.0.23 → 11.0.25. Drift control: regenerating from the base manifests (39cb9c7) with pnpm 10.11.1 in `node:22.23.4-bookworm-slim` gave the base lockfile byte for byte. Frozen dependencies target and full `build` target: both exit 0, with the same five known lint warnings and no errors. Offline set in the built image: 1360 passed, 0 failed, 42 skipped. Backend and storefront `tsc`: exit 0. node-pre-gyp 2.0.3 loads; the tar it resolves is 8.2.1; a gzip archive round-trips through it.
- Expected open count after merge: 5 (glob #77, #78, #84, #85 and cron-parser #49), from 11 today. Dependabot closes alerts only after its rescan on the default branch, so this is not confirmed until the rescan.
- The check `scripts/mq401-2-advisories.mjs` still reports 0 open findings and the same cron-parser residual. It pins the 28 alerts of the MQ-401-2 note and does not cover these.

## Tar 8.2.2 (alert #86, branch chore/tar-86-q from 1cd811c)

- Alert #86 (GHSA-h4px-73qx-fmc4, low, Windows-only) covers tar 8.2.0 to 8.2.1, fix-by 8.2.2. Read-only `gh api`.
- `tar@8.2.2` exists on npm (read-only) and declares `node >=22`, the same as 8.2.1.
- Override: `tar@<8.2.1` was not enough, because it does not cover 8.2.1, which is inside #86's range. It is now `tar@<8.2.2` → 8.2.2. The selector still catches every lower tar copy, as the earlier selector did.
- Reopening #79 to #82: none of their ranges reaches 8.2.2 (their ranges end at 8.2.0, 8.1.9, 8.1.8 and 8.1.5), so they stay closed.
- Proof: drift control, regenerating the base manifests of 1cd811c with pnpm 10.11.1 in `node:22.23.4-bookworm-slim`, gave the base lockfile byte for byte. The lockfile diff is tar 8.2.1 → 8.2.2 only. Frozen dependencies target: exit 0. Full build target: exit 0, 5 known lint warnings, 0 errors. Offline set in the built image: 1387 passed, 0 failed, 42 skipped. Backend and storefront `tsc`: exit 0. node-pre-gyp 2.0.3 loads, the tar it resolves is 8.2.2, and a gzip archive round-trips. `scripts/mq401-2-advisories.mjs` and its tests: 0 open findings, 6 of 6 pass.
- Expected open count after the rescan: 5, from 6 (#86 closes). Remaining: glob #77, #78, #84, #85 (accepted residuals) and cron-parser #49.

## Lockfile refresh (no override left behind)

| Package | From → to | Alerts |
| --- | --- | --- |
| `axios` | 1.20.0 → 1.22.0 | #50, #52 |
| `brace-expansion` | 1.1.18 → 1.1.21 | #17 |
| `cross-spawn` | 7.0.6 → 7.1.1 | #35, #42, #43 |
| `follow-redirects` | 1.16.0 → 1.16.3 | #19, #20, #26 |
| `js-yaml` | 4.3.1 → 4.3.2 | #13 |
| `js-yaml` | 4.3.2 → 4.3.3 | #83 |
| `tar` | 8.1.4 → 8.2.1 | #79, #80, #81, #82 |
| `tar` | 8.2.1 → 8.2.2 | #86 |
| `postcss-selector-parser` | 6.1.4 → 6.1.6 | #24, #51 |
| `protobufjs` | 7.6.5 → 7.6.6 | #44, #45 |
| `source-map-js` (under `postcss@8.5.26`) | 1.2.1 → 1.3.0, already locked | #18 |
| `minimatch` 10 | gone: `@typescript-eslint/*` 8.72.0 → 8.77.0, already locked | #27, #38 |
| `minimatch` 11 | 11.0.4 → 11.0.23, already locked, through `glob@14.0.6` | #36, #37, #38 |
| `minimatch` 11 | 11.0.23 → 11.0.25, through `glob@14.0.6` and `glob@14.0.9` | #76 |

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
