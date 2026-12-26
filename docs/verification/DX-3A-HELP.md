# DX-3a: Help Center and landing FAQ

Branch `feat/dx-3a-help`, from main `180a934`. Released by Xyrel through Opus.

## Changes
- `help/layout.tsx` (new) puts every help page on `SiteFrame`, the frame of the landing page. The page drops its own header, main, footer and skip link. The title sits in a band under the header.
- `help/help.module.css` is rewritten in palette B role names: no hex colours, gradients, serif, uppercase labels or local tokens.
- Landing FAQ (`platform.module.css`): in `prefers-reduced-motion: no-preference` the answer opens and closes through `::details-content` (height and opacity, 220ms). Otherwise it is instant. Native `details`, no script. Browsers without `::details-content` change at once.
- Wording sheet applied to `help/chapters.ts` (accepted by Opus): "Platform" becomes "Merqloom home page" or "Merqloom site"; "demo store" and "simulated order" become test-mode wording as the store says it; "Buyers" becomes "Shoppers". The table is in the PR body.

## Red first
- `scripts/dx-3a-help.test.mjs`: 0 of 4 before the code, 4 of 4 after. The wording test (5th case) failed before the edit and passes after.
- Browser, `--before 180a934`: the FAQ opened at once (heights 66, 216, 216 at 0, 90 and 600ms), and the help phase found banned wording in the old chapters.

## Checks run
- Offline, pinned Node 22.23.4, no network: `dx-3a-help` 5, `dx-1-landing` 22, `dx-2-store` 11, `dx-a-accounts` 17, `dx-o-orders` 21, `merchant-quote-panel` 25, `mq401-1-fixes` 35, `c6-journeys-api` 35 all pass. Typecheck exit 0, lint 0 errors.
- Stack `node scripts/dx-2-runner.mjs` at `2f5d7fc`: PASS. Chromium 156.0.8078.159. Cleanup verified.
  - Help phase: 4 chapters × 5 widths × light, dark, system; no overflow, contrast or banned wording; 200% text at 320, 390 and 768 fits with no broken heading words.
  - FAQ phase, motion allowed: heights while opening 66, 120, 216 (at 0, 90, 600ms), closing 216, 118, 66. Reduced motion: 66, 216, 216 (instant). No script: opens then closes. Keyboard: focus ring shown, Enter opens.
- Screenshots: `dx-2-shots-before-000f928439dd` and `dx-2-shots-after-9c498fe2b3c8` in `.git/merqloom-handoffs/`.

## Limits
- `merchant-google-panel` and `merchant-publication-read` fail on main `180a934`; #174 fixes both, and D3a does not touch them.
- Not run: `public-copy.test.mjs` (needs the built app), the full C6 run, guarded browser specs.
- The animation is verified on Chromium only. The 404 for unknown guides is rendered by `proxy.ts` and is unchanged.
- `scripts/dx-2-browser.js` and `dx-2-runner.mjs` also change in #174 (new phases); expect a small conflict to rebase.

## Rollback
Revert the PR. Nothing else (data, config, routes) changed.
