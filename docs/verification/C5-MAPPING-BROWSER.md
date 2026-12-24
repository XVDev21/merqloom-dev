# C5-U · Admin mapping and exception screens · verification record

Lane C5-U of [C5-MAPPING](../handoffs/C5-MAPPING.md) (Amendment 1, A7 wire types). Recorded 2026-12-24.

**This is not C5a acceptance.** The browser specification passed against the C5-S routes in a scratch merge of unmerged branches, with the runner's iteration mode. Acceptance is the combined C5-I run.

## What changed

- The Suppliers screen gains **Exceptions** and **Mappings** sections, and `/app/suppliers/mappings/:id`, shown only when `GET /admin/supplier/mappings` answers. With the proof off, the screen keeps its MQ-204 content.
- Wire types are declared locally in `suppliers/mapping-types.ts`. Nothing outside `apps/backend/src/admin/routes/suppliers/**` imports server code for these sections.
- Retiring asks for confirmation when it removes a stock link or reserves the supplier SKU: an approved mapping, or a draft adopted from a legacy import.
- While a retirement is unfinished (`approved`, `linked: false`), the cost form is hidden so that finishing it is the only next step. The server would still accept a cost.
- No dependency, colour or configuration changes.

## Checks at source head `7511766`

Offline disposable container (`docker run --network none`), Node 22.23.4, locked dependencies.

| Command | Outcome |
|---|---|
| `node --test scripts/supplier-mapping-view.test.mjs` | 18 pass, 0 fail |
| `pnpm run lint` (apps/backend) | 0 errors, 5 warnings, all in files this lane did not change |
| `pnpm run typecheck` (apps/backend) | exit 0 |
| `pnpm run build` (apps/backend) | exit 0 |

The view tests were written first: 15 of 15 failed with `Cannot find module './src/admin/routes/suppliers/mapping-view.ts'`. A sixteenth, for a write that a later read shows saved, failed before its change. The two for the confirmation and the cost form, added after review, failed with `is not a function`.

The test file is **not** in the root `pnpm test` list, so CI does not run it. Adding it means editing `package.json`, outside this lane's reserved paths.

## Browser run

`node scripts/c5-runner.mjs --combined --browser-only`, Chromium, synthetic fixture, internal network with no outside access. **Iteration only.** Scratch merge `3457520` (never pushed) of:

| Input | Commit |
|---|---|
| This lane | `7511766` |
| `main` (includes C5-Q and C5-S) | `990510d` |
| `feat/c5-integration` (runner) | `94e5272` |

All six phases of `scripts/supplier-mapping-browser.js` passed: `gate-off`, `read-states`, `lifecycle`, `writes`, `exceptions`, `render`.

`render` covers the Suppliers screen and an approved mapping's detail at 320, 390, 768, 1280 and 1440 px in light, dark and system (both schemes): no overflow, targets of at least 44 px up to 390 px, text contrast by computed colour. It also covers 200% text at 320 and 1280 px (no overflow), keyboard (every stop reached changes its outline or shadow when focused) and reduced motion (no running animations).

The specification stubs what the disposable stack cannot produce on demand: a truly empty list and queue, an unfinished retirement and a reconciliation item. Page-load reads are delayed or failed with `page.route`; write faults go through the runner's proxy.

Found by the iterations and fixed here:

| Finding | Fix |
|---|---|
| "Choose a reason" at 3.32:1 in the dark theme (Medusa's muted placeholder token) | Placeholder uses the existing subtle token |
| With an unsaved cost typed, Approve did not say which cost it would approve | The step names the saved cost |
| Specification signed the proof-off operator with a `map` binding, which is invalid before C5-S | Proof-off uses the MQ-204 capabilities |
| Specification counted requests sent; Admin mounts an extension route twice and cancels the first | Counts answered probes, and compares with the overview read |
| The cancelled first read used up the runner's one-shot fault on page-load reads | Those reads are faulted in the browser |
| Retire dialog captured mid-fade | Specification waits before the capture |
| Focus check accepted a button's resting shadow as a ring | Compares the focused and resting styles |
| Review: retiring an adopted draft dismissed its imported link without asking | Confirmation, checked in `lifecycle` |
| Review: an unfinished retirement still offered "Save cost" | Form hidden, checked in `exceptions` |
| `exceptions` failed with `Route is already handled`: the queue row reads the same before the stubbed detail arrives, so routes were removed with that read in flight | Waits for the detail response, then removes the routes and waits for their handlers |

## Not checked

- No width or theme matrix for loading, failed, denied, read-only, empty, draft, legacy or retired states, or for the confirmation dialog (seen at 1280 px light only).
- The contrast measure skips disabled controls and input placeholders.
- No screen reader, no Firefox or WebKit, no physical phone. Native Admin needs JavaScript, so there is no no-script path.
- Supplier request journeys under a `map` binding: mock requests are unavailable in this fixture.

## Rollback

Revert the C5-U commits. They add no data, schema or configuration. With the proof off, the only runtime difference before revert is one `GET /admin/supplier/mappings` probe answered 404.
