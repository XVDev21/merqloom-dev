# C5-U · Admin mapping and exception screens · verification record

Lane C5-U of [C5-MAPPING](../handoffs/C5-MAPPING.md) (Amendment 1, A7 wire types). Recorded 2026-12-24.

**This is not C5a acceptance.** The C5-S routes did not exist when these checks ran. Only the proof-off behaviour was checked against the real server. The mapping and exception screens were checked in a real Admin with their two route families answered by stubs.

## What changed

- The Suppliers screen gains **Exceptions** and **Mappings** sections, and `/app/suppliers/mappings/:id`, shown only when `GET /admin/supplier/mappings` answers. With the proof off, the screen keeps its MQ-204 content.
- Wire types are declared locally in `suppliers/mapping-types.ts`. Nothing outside `apps/backend/src/admin/routes/suppliers/**` imports server code for these sections.
- No dependency, colour or configuration changes.

## Checks at source head `64bad2e`

Offline disposable container (`docker run --network none`), Node 22.23.4, locked dependencies.

| Command | Outcome |
|---|---|
| `node --test scripts/supplier-mapping-view.test.mjs` | 16 pass, 0 fail |
| `pnpm run lint` (apps/backend) | 0 errors, 5 warnings, all in files this lane did not change |
| `pnpm run typecheck` (apps/backend) | exit 0 |
| `pnpm run build` (apps/backend) | exit 0 |

The view tests were written first: 15 of 15 failed with `Cannot find module './src/admin/routes/suppliers/mapping-view.ts'`. A sixteenth, for a write that a later read shows saved, failed before its change.

The test file is **not** in the root `pnpm test` list, so CI does not run it. Adding it means editing `package.json`, outside this lane's reserved paths.

## Browser iteration

`node scripts/c5-runner.mjs --combined --browser-only`, from a scratch merge of `090634c` (`64bad2e` plus a specification-only change) with `feat/c5-integration` at `94e5272`. Chromium, synthetic fixture, internal network with no outside access. Iteration only.

- **`gate-off` (this lane's specification, real server):** passed. No new section, label or queue request; one answered mappings probe, none on Refresh; the detail route says the mapping is not available.
- **`stub-ui` (throwaway specification, never committed):** passed. `page.route` answered `/admin/supplier/mappings` and `/admin/supplier/exceptions` in the A7 shapes. Admin, sign-in, the overview and the native variant search were real.
  - Journeys: draft, save cost with a waiting state, revision conflict keeping the typed value, unconfirmed approval then retry, retire without a reason, keep, then confirm, a lost answer resolved as saved, collision link, two exception action links, legacy adoption.
  - Renders of the Suppliers screen and an approved mapping's detail at 320, 390, 768, 1280 and 1440 px in light, dark and system (both schemes): no overflow, targets of at least 44 px up to 390 px, text contrast by computed colour.
  - 200% text at 320 and 1280 px: no overflow. Keyboard: every stop reached changes its outline or shadow when focused. Reduced motion: no running animations.

A stub shows that the screens handle a response. It does not show that the server sends it.

Found by the iterations and fixed here:

| Finding | Fix |
|---|---|
| "Choose a reason" at 3.32:1 in the dark theme (Medusa's muted placeholder token) | Placeholder uses the existing subtle token |
| With an unsaved cost typed, Approve did not say which cost it would approve | The step names the saved cost |
| Specification signed the proof-off operator with a `map` binding, which is invalid before C5-S | Proof-off uses the MQ-204 capabilities |
| Specification counted requests sent; Admin mounts an extension route twice and cancels the first | Counts answered probes, and compares with the overview read |
| Retire dialog captured mid-fade | Specification waits before the capture |
| Focus check accepted a button's resting shadow as a ring | Compares the focused and resting styles |

## Not checked

- `read-states`, `lifecycle`, `writes`, `exceptions` and `render` in `scripts/supplier-mapping-browser.js` have **never run**. They need the C5-S routes and the `map` capability, and should be expected to need corrections on first run.
- No width or theme matrix for loading, failed, denied, read-only, empty, draft, legacy or retired states, or for the confirmation dialog (seen at 1280 px light only).
- The contrast measure skips disabled controls and input placeholders.
- No screen reader, no Firefox or WebKit, no physical phone. Native Admin needs JavaScript, so there is no no-script path.
- Existing supplier journeys under a `map` binding, and the gate-on `skipped` import rows against the real route.

The specification stubs what the disposable stack cannot produce on demand: a truly empty list and queue, an unfinished retirement and a reconciliation item.

## Rollback

Revert the C5-U commits. They add no data, schema or configuration. With the proof off, the only runtime difference before revert is one `GET /admin/supplier/mappings` probe answered 404.
