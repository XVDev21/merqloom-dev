# MQ-401-2 · Advisory check and fix plan

Lane MQ-401-2-T. Contract: [MQ-401-2-DEPENDENCIES.md](../handoffs/MQ-401-2-DEPENDENCIES.md). Base `b6a8e88`. Draft: phase 1, no lockfile writes yet.

## Check

```
node scripts/mq401-2-advisories.mjs                 # offline; exit 1 on an open finding or a stale residual
node --test scripts/mq401-2-advisories.test.mjs
```

[MQ-401-2-advisories.json](MQ-401-2-advisories.json) pins the 28 alerts open on 25 December 2026. The check compares every locked version with them; it does not learn about advisories published later.

Red first on `b6a8e88`: 30 findings from 28 alerts (#38 and #47 each match two locked versions). With the residual named: 29 open, 1 residual.

## Plan per alert

Route 1: the parent is removed by MQ-401-2-S. Route 2: lockfile refresh inside the parent's declared range. Route 3: scoped override within the parent's major. Parent ranges and published versions were read from the public registry with `npm view` in a disposable `node:22.23.4` container.

| Alerts | Locked | Path from a workspace package | Parent asks | Plan |
| --- | --- | --- | --- | --- |
| #10 | `ajv@8.13.0` | backend > `@medusajs/dashboard` > `@hookform/resolvers` | `~8.13.0` (`@rushstack/node-core-library`), `^8` (others) | 3: 8.18.0 |
| #13 | `js-yaml@4.3.1` | root > `eslint` > `@eslint/eslintrc` | `^4.3.0` | 2: 4.3.2 |
| #14 | `js-yaml@3.15.1` | backend > `jest` > ... > `@istanbuljs/load-nyc-config` | `^3.13.1` | 1 (`jest`), else 2: 3.15.2 |
| #17 | `brace-expansion@1.1.18` | root > `eslint` > `minimatch@3` | `^1.1.7` | 2: 1.1.21 |
| #18 | `source-map-js@1.2.1` | storefront > `postcss` | `^1.2.1` | 2: 1.2.2 |
| #19, #20, #26 | `follow-redirects@1.16.0` | backend > `@medusajs/cli` > `@medusajs/telemetry` > `axios` | `^1.16.0` | 2: 1.16.2 |
| #24, #51 | `postcss-selector-parser@6.1.4` | storefront > `tailwindcss` | `^6.1.1`, `^6.1.2` | 2: 6.1.6 |
| #27, #38 | `minimatch@10.2.6` | root > `@medusajs/eslint-plugin` > `@typescript-eslint/parser@8.72.0` > `typescript-estree` | `^10.2.2` | 2: refresh `@typescript-eslint/*` 8.72.0 inside `^8.72.0` (8.73 and later ask `minimatch ^11`; 8.77.0 is already locked) |
| #34, #48 | `glob@14.0.2` | backend > `@medusajs/cli` | exactly `14.0.2` (`@medusajs/cli`, `@medusajs/framework`, `@medusajs/admin-bundler`, all 2.23.0) | 3: 14.0.6 |
| #35, #42, #43 | `cross-spawn@7.0.6` | root > `eslint` | `^7.0.6`, `^7.0.3` | 2: 7.1.1 |
| #36, #37, #38 | `minimatch@11.0.4` | backend > `@medusajs/cli` > `glob@14.0.2` | `^11.0.0` (`glob@14.0.6` asks `^11.0.5`) | 2: 11.0.8 or later |
| #40, #41 | `dompurify@3.4.17` | backend > `@medusajs/medusa` > `@medusajs/cloud` | exactly `3.4.17` (`@medusajs/cloud@2.23.0`) | 3: 3.5.0 (what newer `@medusajs/cloud` asks) |
| #44, #45 | `protobufjs@7.6.5` | backend > `@medusajs/cli` > `@medusajs/deps` > OpenTelemetry > `@grpc/proto-loader` | `^7.5.5` | 2: 7.6.6 |
| #46 | `semver@6.3.1` | storefront > `next` > `styled-jsx` > `@babel/core` | `^6` | 2: 6.3.2 |
| #47 | `semver@7.5.4` | backend > `@medusajs/cli` > ... > `@rushstack/node-core-library` | `~7.5.4` | 3: 7.8.6 |
| #47 | `semver@7.8.5` | backend > `jest` > `jest-snapshot` | `^7.5.3` | 1 (`jest`), else 2: 7.8.6 |
| #49 | `cron-parser@4.9.0` | backend > `@medusajs/medusa` > `node-schedule` | `^4.2.0` | **Residual**: the fix is a new major |
| #50, #52 | `axios@1.20.0` | backend > `@medusajs/cli` > `@medusajs/telemetry` | `^1.20.0`, `^1.12.0`, `1.x` | 2: 1.22.0 |

The planned overrides, to be confirmed against the lockfile after S merges:

```json
"ajv@>=8.0.0 <8.18.0": "8.18.0",
"glob@>=14.0.0 <14.0.6": "14.0.6",
"dompurify@>=3.0.0 <3.5.0": "3.5.0",
"semver@>=7.0.0 <7.8.6": "7.8.6"
```

Each selector covers only vulnerable versions of the locked major, so no override moves a dependency across a major. The `glob` and `dompurify` overrides replace exact pins in the Medusa packages named above; Opus ruled them inside the contract (same major). The proof includes `medusa build` with the Admin bundle and the full C6 runner. An override that breaks either is dropped and its alert recorded as a residual.

## Effect of S's removals (predicted)

Dropping the contract's package list from the importers leaves only #14 and `semver@7.8.5` unreachable. Every other finding is still reached through a package that stays. This is a reading of the current lockfile, not a resolution: S's lockfile is what counts.
