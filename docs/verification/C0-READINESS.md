# C0 readiness · 17 December 2026

Xyrel authorized C0 planning, audit and isolated qualification. Accepted reference `6b8ed4d969c74ffa1b6d4c518619ec07b1508548` matched local and remote main before the planning worktree was created. One retained preview, four healthy services. The preview backend and merchant routes use the older preview-5522f66 mounts. A read-only database check found no merchant_activation table. The accepted disposable activation proof therefore does not establish retained deployment readiness.

## C0-S · Sol's read-only review

Astra reviewed Sol's audit against the base sources. C1 should start with three independent checks.

1. [Demo bootstrap](../../apps/backend/src/migration-scripts/initial-data-seed.ts) and the [catalog upgrade](../../apps/backend/src/migration-scripts/mq102-catalog.ts) expect fixtures. Exercise a clean commercial path twice and retain the historical demo path.
2. [Catalog](../../apps/storefront/src/app/store/catalog.ts), [cart and receipt](../../apps/storefront/src/app/store/cart-native.ts) and [checkout](../../apps/storefront/src/app/store/checkout/action/route.ts) have PHP assumptions. Scope explicit USD prices to the new profile. Verify restored receipts, missing prices and currency mismatches. Require one synthetic direct order across concurrent submissions and lost responses before payment integration.
3. [Account](../../apps/storefront/src/app/store/account/page.tsx) reads the current browser cart. Binding verified identity to a Medusa customer and channel is a separate prerequisite for order access. Keep native Admin restricted and the [supplier proof](MQ-203B-DISPATCH.md) isolated until missing links, asynchronous recovery and uncertain external outcomes are covered.

## C0-Q · Claude Code 2.1.351

Astra ran two separate restricted sessions outside the product checkout with sanitized local instructions, a skills briefing and a disposable HTML fixture. Read and scoped Edit were available for the exercise. The architecture review used Read only on selected tracked source exports from the base SHA. No live credentials, merchant data or production tools were provided. Astra ran the assertions and Playwright. These checks establish the limited roles below.

| Model reported by CLI | Astra disposition | Evidence and limits |
| --- | --- | --- |
| claude-sonnet-5-5 | PASS for assigned isolated UI and browser specifications | Discovered marker C0-Q-17, edited the timeout fixture only, explained skipped tools and corrected two review assumptions after challenge. Expired and absent carts differ. Only one applicant can be active. Astra verified the singleton constraint in the [migration](../../apps/backend/src/modules/merchant-applicant/migrations/Migration20261212000100.ts). |
| claude-opus-5-5 | PASS for independent read-only review | Discovered the marker, corrected the practice fixture, identified the hard-coded PHP region, proposed a disposable flag matrix and identified the prohibited shared currency edit. |

Both initial timeout fixtures failed the required heading, original-reference guidance and action checks. Both final fixtures displayed **Awaiting confirmation**, directed the operator to check the original reference and exposed zero purchase actions. Playwright verified each at 390 and 1440 px with zero horizontal overflow. This checks presentation only. Sol must prove durable recovery separately. Application writes require an explicit handoff after contract acceptance.

## Skill inventory and transfer policy

Astra verified the following source manuals locally. The table is a manifest of manual fingerprints, not permission to redistribute the underlying packages. The practice sessions used a behavioral briefing. No skill code or hooks were copied. The Claude project starts at [CLAUDE.md](../../CLAUDE.md).

| Source | Manual SHA-256 | Scope |
| --- | --- | --- |
| adaptive-code-verification | `cfb57632c3f53e76383906e10b7aa6429a44c9d365a4a2653d0c6bc6d890adb3` | Local snapshot 2026-12-17 |
| commerce-conversion-strategy | `dc239090cf19656357ee99399c617776f636f85879a0fe9a3065781e35d20611` | Local snapshot 2026-12-17 |
| design-taste-frontend | `3435ed963b15a1b6447746ec8844ab2cd38d8d2e8ead3451937f42df01e408c4` | Local snapshot 2026-12-17 |
| design-motion-principles | `599f42dbf011df38f3fcaf1497533af447d91cf97443b92439455af103c25b2e` | Local snapshot 2026-12-17 |
| playwright-cli | `b07a6cbe4e5b638046fe0b9df0e84783cb9899f0aed3db1eef915601c3260a64` | Local snapshot 2026-12-17 |
| ui-ux-pro-max | `b4f16d368d4c22972e2523c9f5bf7e24f1d6230224899b18ff7d6001b10c6bf4` | Local snapshot 2026-12-17 |
| superpowers/systematic-debugging | `4dde5f76c1be1fa303299b7396dfe628ea91ed46e77287886894192647ef7ea8` | 7.1.0 |
| superpowers/test-driven-development | `64b03fce4aee5a97a93160cea8111f3ba13a17b7c001db4bd5836d67fd10705d` | 7.1.0 |
| superpowers/verification-before-completion | `2befe7fc55bcadaa3d97dd9e8efeb633d2561c0ebe74c5a8b17c4d9e7e4520b3` | 7.1.0 |
| superpowers/writing-plans | `8b9dc99f47da6f61983203fe4dc0f47d4ca7bdb75bfe81964b2ccbf3b32e3b3b` | 7.1.0 |
| superpowers/using-git-worktrees | `6bbbcfc3efe0babb016239d0a9faa487a5dc4714e4a20f45994c19950a3ecdd0` | 7.1.0 |

Astra owns the inventory. Before any proposed port, verify the source version, full package checksum, license, hooks, dependencies and permission. Record destination and review date for each approved copy under `.claude/skills/<name>/`. Until then keep the original installed tools under Astra's verification workflow. Report any unavailable capability and its effect. No global changes.

Qualification does not authorize a provider, production access, release, model substitution or spending. On missing owner input, hold the affected work and route the question to Xyrel via Astra. The [decision register](../roadmap/COMMERCIAL_PILOT.md) controls scope.

## C0-R · Independent review and decisions

- Sol identified a conflict between the historical shared-checkout guidance and the commercial worktree procedure. **O7 · 17 December 2026** records Xyrel's approval of the recommended path, including the proposed C0 worktree policy, following the Edition 02 directive (page 23 explicitly permits worktrees). Astra interprets this as a commercial-pilot exception for isolated assignments. Keep one shared owner preview on accepted main, one writer per reserved change and no concurrent edits there. The first use was this isolated documentation worktree. No product worktree is released here.
- Opus independently flagged the same checkout ambiguity and the difference between dependency readiness and owner release. The working agreement now reserves the shared preview, and the plan records the C1 and C3 release condition. O5 adds confirmation of Philippine USD price display, invoices, receipts and tax treatment before commercial publication or payment integration.
- For the final disposition, see [PR #58](https://github.com/XVDev21/merqloom-dev/pull/58). C0 closes only on the recorded independent review, green current-head CI and merge. The C1 release decision remains separate.
