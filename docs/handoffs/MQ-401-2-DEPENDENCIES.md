# MQ-401-2 · Dependency cleanup and advisories before staging

**Status:** DRAFT, revision 1. Opus is acting lead for Astra, 25 December 2026. Released by Xyrel: "please merge, then continue and delegate the development plans please". Lanes start on this record; this file merges with Xyrel's approval. Every merge of the work needs Xyrel's approval.

**Base:** main `b6a8e88` (MQ-401-1 accepted; 28 open Dependabot alerts: 1 critical, 11 high, 15 medium, 1 low; all transitive, all in `pnpm-lock.yaml`).

**Source:** the [MQ-401-0 gap register](../verification/MQ-401-0.md) rows G-W1-2 and G-W1-3, and the candidate tables in [MQ-401-0-AUDIT.md](../verification/MQ-401-0-AUDIT.md) section W1.2.

## In scope

| Gap | Work | Done when |
| --- | --- | --- |
| G-W1-3 | Remove the **low-risk** zero-reference packages only. Storefront: `@adyen/adyen-web`, `@stripe/stripe-js`, `@stripe/react-stripe-js`, `instantsearch.js`, `react-instantsearch`, `@medusajs/instantsearch-adapter`, `@types/react-instantsearch-dom`, `@medusajs/js-sdk`, `@medusajs/icons`, `@medusajs/ui-preset`, `@headlessui/react`, `@radix-ui/react-accordion`, `@radix-ui/react-slider`, `tailwindcss-radix`, `react-country-flag`, `clsx`, `lodash`, `@types/lodash`, `qs`, `pg`, `@types/pg`, `@babel/core`, `babel-loader`, `ansi-colors`, `prettier` (2.x). Backend: `jest`, `@swc/jest`, `@types/jest`, `@medusajs/test-utils`, `yalc`, `prop-types`. Re-check each name's references on the base first; a package with any real use stays and is named in the note. | Frozen install, lint, typecheck and both builds pass; the C6 runner passes on the combined head. |
| G-W1-2 | For each open alert: its path from a workspace package, the patched version, and the fix. Prefer, in order: (1) the alert disappears because G-W1-3 removed its parent; (2) a patched version inside the parent's declared range (lockfile refresh only); (3) a scoped `pnpm.overrides` entry with a range selector (`"pkg@<range>": "<patched>"`) that stays within the major the parent asks for. A fix that needs a new major, a Medusa upgrade or a source change is **not** made: it is listed as a residual with the reason. | An offline lockfile check passes (no locked version in a listed vulnerable range, except named residuals); the alerts are re-read after merge and match the note. |

## Not in scope

- Medium- and high-risk candidates: `@swc/core`, `@medusajs/dashboard`, `@medusajs/admin-shared`, `@medusajs/caching`, `@medusajs/draft-order`, `react-i18next`, root `jiti` and root `prettier`.
- Medusa 2.24 or any semver-major upgrade. Dependabot config changes.
- Any application source change. If a removal breaks a build, the package stays.
- Merging Dependabot PRs that touch `pnpm-lock.yaml` while this slice is open: Opus holds them and reports them to Xyrel.

## Registry use

Lockfile changes need the public npm registry (package names and versions only), as the existing image builds and Dependabot already do. Run it only inside the pinned disposable runtime (Node 22.23.4, pnpm 10.11.1). No tokens, no `.npmrc` changes, no publish.

## Lanes and reserved paths (one writer each)

**MQ-401-2-S, Sonnet: package cleanup (G-W1-3).**
- `apps/storefront/package.json`, `apps/backend/package.json`
- `pnpm-lock.yaml`, **first writer**: holds it until its PR merges, then hands it to T.
- `docs/verification/MQ-401-2-CLEANUP.md`: for each package, the reference re-check, removed or kept and why; the commands; which open alerts drop out (read from the lockfile).
- One commit per manifest. Open PR; leave it open.

**MQ-401-2-T, Co-Engineer: advisories and proof (G-W1-2).**
- Phase 1, in parallel with S, no lockfile writes: `scripts/mq401-2-advisories.mjs` (offline; parses `pnpm-lock.yaml`; checks every locked version against `docs/verification/MQ-401-2-advisories.json`, a pinned table of package, vulnerable range, patched version and GHSA id taken from the 28 open alerts) and `scripts/mq401-2-advisories.test.mjs`. Red first: fails on `b6a8e88`. Draft the per-alert plan in `docs/verification/MQ-401-2-ADVISORIES.md`.
- Phase 2, after S merges: root `package.json` (`pnpm.overrides` only) and `pnpm-lock.yaml`, second writer. Then the advisory check is green except named residuals.
- Proof on T's final head (which contains S): frozen install, lint, typecheck, both builds, the full C6 runner and the full MQ-401 runner (`node scripts/mq401-runner.mjs`, and `--red`). Cleanup verified on every run.
- Open PR; leave it open.

## Rules carried over

Disposable synthetic resources only, unique names, `--internal` networks, the shared `c5-heavy.lock`. No retained services, published ports, provider changes, secrets or costs. Never touch the preview at `/home/vonspc/merqloom-dev` or its stack. Do not run the full test suite on the owner host. Never claim an unexecuted check. Both Foundation and Compose on push and PR must pass at the reviewed head. Opus reviews; Xyrel approves every merge. Any surprise (a removal that needs a source change, an override that needs a major, a new critical) stops the lane and comes to Opus.

## Rollback

Revert each PR. S's revert restores the packages; T's revert removes the overrides. Both are manifest and lockfile changes only.
