# MQ-401-2-S · Package cleanup record (G-W1-3)

Lane S (Sonnet). Contract: [MQ-401-2-DEPENDENCIES.md](../handoffs/MQ-401-2-DEPENDENCIES.md) (PR #158). Base: main `b6a8e88`. 25 December 2026.

## Result

31 candidates named in the contract. **30 removed (24 storefront, 6 backend), 1 kept (`pg`).** Two commits (one per manifest) and one lockfile commit. No source, config, root `package.json` or `.npmrc` change.

| | Before | After |
| --- | --- | --- |
| Lockfile `packages:` entries | 1695 | 1415 (280 removed, **0 added**) |
| Lockfile `snapshots:` entries | 1126 | 948 (194 removed, 16 re-keyed peer variants of packages already locked) |
| Storefront dependencies | 24 + 17 dev | 7 + 10 dev (24 removed) |
| Backend dependencies | 14 + 15 dev | 14 + 9 dev (6 removed) |

## Reference re-check on `b6a8e88`

Method: `git grep -F` for each name (and its import forms) over every tracked file except both `package.json` files, `pnpm-lock.yaml`, `docs/handoffs/` and `MQ-401-0-AUDIT.md` (which name the packages without using them). The scan covers `apps/*/src`, `scripts/`, `tailwind.config.js`, `postcss.config.js`, `next.config.mjs`, `medusa-config.ts`, the eslint configs, `Dockerfile`, `compose.yaml` and `.github`. Scripts that load a package through `createRequire(apps/storefront/package.json)` were checked by that name too.

| Package(s) | References | Decision |
| --- | --- | --- |
| `@adyen/adyen-web`, `@stripe/stripe-js`, `@stripe/react-stripe-js` | 0 | removed |
| `instantsearch.js`, `react-instantsearch`, `@medusajs/instantsearch-adapter`, `@types/react-instantsearch-dom` | 0 | removed |
| `@medusajs/js-sdk`, `@medusajs/icons`, `@medusajs/ui-preset` | 0 (`tailwind.config.js` has no preset or plugin) | removed |
| `@headlessui/react`, `@radix-ui/react-accordion`, `@radix-ui/react-slider`, `tailwindcss-radix` | 0 | removed |
| `react-country-flag`, `clsx`, `lodash`, `@types/lodash`, `qs` | 0 (the only whole-word hits are in a bundled 3D viewer artifact under `docs/design/`, not an import) | removed |
| `@types/pg` | 0 (no TypeScript file imports `pg`) | removed |
| `@babel/core`, `babel-loader`, `ansi-colors`, `prettier` 2.x | 0 (root `prettier` 3 is separate and stays) | removed |
| `jest`, `@swc/jest`, `@types/jest`, `@medusajs/test-utils`, `yalc`, `prop-types` (backend) | 0 (`tsconfig.json` lists a `jest-coverage` exclude folder only) | removed |
| **`pg`** (storefront) | **real use: 38 references, 30+ files** | **kept** |

**Why `pg` stays.** The runners and tests load it by resolving from the storefront package, for example `createRequire(new URL('../apps/storefront/package.json', import.meta.url))('pg')` in `scripts/c6-fixtures.mjs:20`, `mq302-demo-fixture.mjs:21`, `mq401-restore.mjs:29`, `c4-runner.mjs:423`, `c5b-runner.mjs:457`, and as a direct path `../apps/storefront/node_modules/pg/lib/index.js` in `c1-bootstrap.test.mjs:3` and `c1-receipt.test.mjs:14`. Removing it would break every disposable-stack runner. The audit marked it low-risk by name search in `apps/*/src` only; the scripts directory was the miss. Moving it to a root or `scripts` manifest is a manifest design change and is left for a later decision.

## Commands (pinned image `merqloom-dev-workspace:local`: Node 22.23.4, pnpm 10.11.1)

1. Manifest edits: the removals above, no other key touched.
2. Lockfile, in a disposable container with the public npm registry (package names only, no token, no `.npmrc`, host `HOME` not mounted):
   `pnpm install --lockfile-only --ignore-scripts` (89.9 s). Result: 0 packages added, no version changed.
3. Proof, in a fresh disposable container, tree copied to `/tmp`, nothing written to the worktree:
   `pnpm install --frozen-lockfile --ignore-scripts`, `pnpm -r lint`, `pnpm -r typecheck`, `next build` in `apps/storefront`, `medusa build` in `apps/backend`.

| Check | Result |
| --- | --- |
| frozen install | exit 0 |
| `pnpm -r lint` | exit 0 |
| `pnpm -r typecheck` | exit 0 |
| storefront `next build` | exit 0 |
| backend `medusa build` | exit 0 |

## Open alerts that drop out (28 read via `gh api .../dependabot/alerts`, matched against the lockfile before and after by version range)

| Alert | Package | Locked before | Locked after | Status |
| --- | --- | --- | --- | --- |
| #46 | `semver` `>=6.0.0 <6.3.2` (medium) | 6.3.1 | none | **gone** |
| #14 | `js-yaml` `>=3.0.0 <3.15.2` (high) | 3.15.1 | none | **gone** |
| #47 | `semver` `>=7.0.0 <7.8.6` (medium) | 7.5.4, 7.8.5 | 7.5.4 | still open, one vulnerable version fewer |

The other 25 stay: every remaining vulnerable version is still locked (`axios` 1.20.0, `cross-spawn` 7.0.6, `follow-redirects` 1.16.0, `minimatch` 10.2.6 and 11.0.4, `glob` 14.0.2, `dompurify` 3.4.17, `protobufjs` 7.6.5, `postcss-selector-parser` 6.1.4, `source-map-js` 1.2.1, `brace-expansion` 1.1.18, `cron-parser` 4.9.0, `js-yaml` 4.3.1, `ajv` 8.13.0). They need the G-W1-2 work (lane T) and are not touched here. The count is from the lockfile only; the alerts must be re-read after merge.

## Limits

- Not run: the C6 runner, the MQ-401 runner or any stack. The Co-Engineer runs them on the combined head.
- `--ignore-scripts` was used for the install, so postinstall steps (only `@medusajs/telemetry` is allowed to build) did not run.
- Lint, typecheck and builds ran against the frozen lockfile in a copy; the worktree was not installed into.
- A package with no reference in the repo may still be a peer or build-time need of another package. The two builds and lint passing is the evidence for the 30 removals; a runtime path only a stack exercises is not covered by it.
- Alert status is a version-range match on the lockfile, not a Dependabot re-scan.

## Rollback

Revert the PR: manifests and lockfile only.
