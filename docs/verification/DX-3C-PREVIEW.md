# DX-3c · private merchant preview on the shared palette

Released by the Astra START record `20261226-ASTRA-D3C-QA01-START.md` (Xyrel approved). Branch `feat/d3c-merchant-preview`, based on main `2d87202`. Code tested at `1823ecd`; later commits change this record and one comment.

## What changed

The private preview (`/onboarding/preview`) now uses palette B (`components/palette.module.css`, scope `.site`) and the shared type, space and radius tokens, like the merchant console.

- `(preview)/layout.tsx`: the shared palette scope plus a `.shell` frame (canvas, ink, shared font). The toolbar's links, Appearance control and Sign out form are unchanged, and no link was added.
- `(preview)/preview-shell.module.css`, `onboarding/preview/preview.module.css`: role names only (no hex, gradient, shadow or old brand token), the shared font on every heading (the global `h1`/`h2` rules set Georgia), the 13vw cap on the shop name, 44px targets, the focus role, no motion.
- Global rules that leaked into the preview are overridden: the black `header` rule and 3rem margin (toolbar, hero), the black `li` rule (product cards, variant rows, now the soft `--line` role between variants), and the global `main` width and padding (the notice now spans like the toolbar and a narrow screen keeps its room).
- The empty card's side padding gives way on a narrow screen so a word stays whole at 200% text.
- `preview-catalog.tsx` was not changed: wording, caps, stock labels, USD amounts and the absence of any buying control are as before. No change to price logic, authentication, contract or global tokens. No public page is touched.

## Tests first

`scripts/dx-3c-preview.test.mjs` (13 cases, reads the real CSS and layout and renders `PreviewCatalog` to static markup). Run red against the old styles first (4 of 8 failed, the 4 behaviour guards passed), then green; each later addition (global-rule overrides, the empty card padding, the content frame, the capture spec's variable shadowing) also failed first. It also checks that every phase of the plan has a capture plan and every prepare step exists in the C2 preparation.

## Harness

`scripts/dx-3b-runner.mjs` gained one option, `--plan <scripts/name.mjs>`: the enabled stage then runs the module's phases and prepare steps with its capture spec, and writes `<name>-shots-{before|after}-<id>`. `scripts/dx-3c-runner.mjs` is that plan (and runs the D3b runner with it when executed). No second copy of the stack harness. `scripts/dx-3c-browser.js` is the capture spec; its capture engine is a copy of `dx-3b-browser.js` because `playwright-cli run-code` takes one self-contained file.

## Checks run

Offline (Docker, pinned Node 22.23.4, `--network none`): dx-3c-preview 13 pass; related specs 0 failures (dx-3b-merchant, presentation panel and read, product guide, dx-a-accounts, mq401-1-fixes, publication read, publish panel, visual-progress); typecheck exit 0; ESLint on `src/app/(preview)` clean. The full suite was not run.

Disposable stack (`node scripts/dx-3c-runner.mjs [--before <commit>]`; takes `c5-heavy.lock` itself, commits only, no published ports, synthetic identities and catalog, cleanup verified each run): a fresh install with the setup, presentation, publication and quote proofs on, then 15 phases, each prepared by a worker step and photographed at 320, 390, 768, 1280 and 1440 in light, dark and system with reduced motion:

| State | How it is reached |
| --- | --- |
| Save your shop name first | assigned, not named |
| Name only; name, tagline and introduction, no products | prep name; prep present |
| Ready (Desk Tray, USD 12.34 and 18.50) | published kit with policy approval |
| One variant out of stock; every variant out of stock (operator guidance) | stock changed in the disposable catalog |
| 503, unreadable read, unavailable, waiting, then Try again | proxy fault on the preview read only; the spec checks that the proxy held the mode and the page title |
| Capped catalog: 24 products, 4 of 5 options | 25 eligible products |
| Longest saved words (120 and 600 characters, a 65-character run) | saved through the editor |
| Edit presentation, Back to setup, Appearance (Dark kept after reload), Sign out then Back | clicked as a merchant |
| Expired session, revoked access | session expired, assignment revoked |
| Proof off: the preview answers 404, the setup page still loads | storefront restarted with the proofs off |

Every view is measured for one `h1`, no sideways scroll, contrast of at least 4.5, targets of at least 44px (toolbar included) and banned wording; at 320, 390 and 768 with 200% text for sideways scroll and any word broken inside itself (a hyphenated compound may wrap at its hyphen; a run over 24 characters or an email address may break); at 1280 in light, the keyboard path with a focus ring of at least 2px. Result at `1823ecd`: all 15 phases pass with 0 findings; actions: Edit presentation, Back to setup, Sign out and Back after sign-out landed where expected, Dark was kept after a reload, and the preview after sign-out redirected to sign-in; proof off answered 404 at every width and theme.

Before (main `2d87202`, spec at `61f9499`): 104 words broken at 200% text across 9 phases (shop name, "Products", paragraph text), no other finding kind.

## Evidence (private, local)

Under the primary checkout's `.git/merqloom-handoffs/`: `dx-3c-shots-before-e3f0736e5942129d` and `dx-3c-shots-after-7efddc13e3a3d757` (290 pictures each) and the review gallery built from them with `scripts/visual-progress.mjs`.

## Limits

- The before run used the spec at `61f9499`; the after run the one at `1823ecd`, which differs only by ignoring an email address when counting broken words. The before count above is filtered the same way.
- Proof-off frames are not pictures: the closed preview answers an empty 404, which the browser shows as its own error page, so the answer's status is the evidence.
- The expired and revoked states keep the toolbar's links as before; this task does not change what the preview shows to a signed-out or revoked merchant.
- Contrast, targets and keyboard checks are the capture spec's measurements, not an audit. No screen reader. Chromium only. The D3b runner's default path (legacy and enabled stages) was changed only to read a plan and was not re-run end to end.
- Visual approval is Xyrel's; nothing here records it.

## Rollback

Revert the pull request. It changes the preview layout and two stylesheets, adds a test, a plan, a capture spec and this record, and gives the D3b runner an optional `--plan`; no data, migration, route or contract changes.
