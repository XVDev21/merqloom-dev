# DX-LIGHT · QA plan, capture harness and supervised-run plan

Status: **plan only**. Nothing in this document has been run against a live stack. The offline checks listed under *Verified offline* were run in the pinned deps image; everything under *Not yet run* waits for written admission.

## Verified offline (no services, no preview)

| Check | Where | Result |
| --- | --- | --- |
| Catalog helpers and quick-add decision, favourites, saved filter, inventory fields, review fixes | `scripts/dx-light-catalog.test.mjs` | 21 with the SSR suite, green |
| Server render of the controls with real React (no-script output, first paint, choose-finish href) | `scripts/dx-light-ssr.test.mjs` | green |
| Storefront typecheck | `tsc --noEmit -p apps/storefront` in `merqloom-c1-matrix-deps:35f12660730a3139` | exit 0 with the action stylesheet injected in scratch only |
| Gallery inventory and matrix (5 widths × 3 themes, 200% text at 320/1280, reduced motion, header 850/1000/1100) | `scripts/dx-light-visual.test.mjs` | green |

Run command used (networkless, the tree piped in, no mounts):

    tar -c --exclude=.git --exclude=node_modules --exclude=.next . | docker run --rm -i --network none merqloom-c1-matrix-deps:35f12660730a3139 sh -c 'mkdir -p /workspace && tar -x -C /workspace && cd /workspace && node --test scripts/dx-light-catalog.test.mjs scripts/dx-light-ssr.test.mjs'

The stylesheet `apps/storefront/src/app/store/catalog-actions.module.css` is S's and is not on this branch. For the typecheck it is copied into a scratch stage only.

## Not yet run

### Scenarios for the browser pass (synthetic data only)
1. Saved filter on, then next page, then Back: the filter resets on a new load and the saved set persists.
2. Saved filter with a product loaded later (infinite-style append is not used; the check is the page change).
3. Storage refused (a blocked `localStorage`): favourites still toggle for the view; nothing throws.
4. Choose finish: a link, no POST, the catalog filter in the href.
5. Quick add: a double click sends one add; the button reads "Adding…" until the page is restored.
6. Signed-in unlinked cart: no "Continue to your account" and no guest prompt; the copy "You can change quantities here. No payment is taken." (wording owned by U, see Addendum C).
7. Account menu keeps "Your account" reachable.
8. Widths 320, 390, 768, 850, 1000, 1100, 1280, 1440; light, dark and system; 200% text; reduced motion; keyboard only; visible focus; no horizontal overflow.

### Browser harness
Tool: `playwright-cli` (on PATH; manual at `~/.agents/skills/playwright-cli/SKILL.md`). The deps image has no browser, so the harness runs on the host, not inside the networkless image. Each scenario is one `playwright-cli` session with `--isolated-context`, with synthetic fixtures only and no submissions outside the quick-add check.

### Passive smoke
Read-only GET of existing public pages with no form submission. **Target not yet named**: Astra must say which URL is meant. Nothing has been guessed.

### Supervised full-stack run (not admitted)
- **Admission:** written admission from Astra or Opus is required. Addendum D does not admit a full-stack run.
- **Lock:** the serial heavy lock `/home/vonspc/merqloom-dev/.git/merqloom-handoffs/c5-heavy.lock`. Only one run at a time. The lock is released on every exit path.
- **Memory guard:** the host must be at least 2 GiB free and the guest at least 5 GiB. The guest was 4.43 GiB at the last check, so the guard would refuse. Stopping the preview storefront needs Xyrel's own approval for that run.
- **Caps:** the admission figure is 3200 MiB, as set in C1. The guard thresholds, caps and admission must not change without a new decision.
- **Pressure:** PSI under 5 and no swap-out, sampled twice a minute apart. Deadline 300 s.
- **Resources:** labelled disposable containers and volumes only, no published ports, `--network none` where possible. Removed on every exit. Nothing under `merqloom-dev-*` is touched.
- **Fixtures:** synthetic buyer and product data created by the run, with no real identities.
- **Command:** *not yet defined*. The storefront-plus-services command has to be chosen and written by Astra or Opus. This plan does not invent it.

### Pins before any run
- Lane branch `test/dx-light-catalog` at the reviewed head (currently `48b8b7d`, local, not pushed).
- S's stylesheet `catalog-actions.module.css` blob `2af337f` (commit `b5c7d3d`), integrated by Astra.
- U's cart change at `066f0e1` (pushed, per U) for the signed-in cart scenario.

## Known gaps
- No live browser run has happened. The scenarios above are unexecuted.
- The four source-level tests in `dx-light-catalog.test.mjs` and the SSR suite were written after the code and were not seen red first.
- The cart wording in the signed-in scenario is U's to deliver.
