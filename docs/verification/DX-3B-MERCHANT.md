# DX-3b · merchant workspace and onboarding on the shared palette

Released by the Astra START record `20261226-ASTRA-ENV-AUTH01-D3B-VIS02-START.md`. Branch `feat/d3b-merchant-workspace`, based on main `ad8ec65`. Code tested at `896f6e2`; later commits on the branch change documents only.

## What changed

The merchant console and onboarding pages now use palette B (`components/palette.module.css`, scope `.site`) and the shared type, space and radius tokens, instead of the earlier `shop-palette.module.css` names.

- `(merchant)/layout.tsx`: the console takes the shared palette scope. Its header, brand link, "Merchant console" label and Appearance control are unchanged.
- `merchant.module.css` and the five onboarding sheets (`setup-panel`, `product-guide`, `presentation-form`, `publish-review`, `quote`): role names only (no hex, gradient, shadow or old brand token), the shared font on every heading (the global `h1`/`h2` rules set Georgia), pill buttons, the focus role, 44px targets, motion only under `prefers-reduced-motion: no-preference`.
- Two layout fixes found by looking at the 200% text shots: the panel title is capped (`13vw`) so a long word stays whole, and button side padding is `min(1.25rem, 4vw)` so a label stays whole on a narrow screen.
- No change to auth, operator boundaries, names, sign-out, setup, failure and retry, no-JS behaviour or actions. No public page, preview group, global token, Admin or backend file is touched.

## Tests first

`scripts/dx-3b-merchant.test.mjs` (6 cases, reads the real CSS and layout): palette scope and header, role names only, no serif and a named heading font, pill controls and focus role, motion only in the no-preference block, button padding. Each was run red against the old styles first (first run 4 of 5 failed; the publish heading case failed 4 pass 1 fail; the button padding case failed 5 pass 1 fail) and then green.

## Checks run

Offline (Docker, pinned Node 22.23.4, `--network none`), at `896f6e2`:

| Spec | Result |
| --- | --- |
| dx-3b-merchant | 6 pass |
| dx-2b-access | 9 |
| merchant-google-panel | 28 |
| merchant-presentation-read | 7 |
| merchant-product-guide | 8 |
| merchant-quote-panel | 25 |
| merchant-quote-read | 8 |
| merchant-publication-read | 14 |
| merchant-publish-panel | 19 |
| merchant-setup-panel | 9 |
| merchant-setup-read | 16 |
| merchant-setup-integration | 1 pass, 1 skipped (needs the stack) |
| merchant-setup-view | 1 pass, 2 skipped (need the stack) |
| mq401-1-fixes | 35 |
| dx-a-accounts | 17 |
| dx-1-landing | 22 |
| visual-progress | 11 |

0 failures. Typecheck exit 0. ESLint on `src/app/(merchant)`: no output. The full suite was not run.

Disposable stack (`node scripts/dx-3b-runner.mjs [--before <commit>] [--only legacy|enabled]`; takes `c5-heavy.lock` itself, uses commits only, no published ports, label-based cleanup verified each run):

- Legacy states, 8 phases (register, onboard, setup-down, recovered, setup-malformed, expired, off, revoked): the unchanged C2-I behaviour spec `merchant-setup-integrated-browser.js` passes on the new app for all 8, and the capture spec finds 0 problems.
- Enabled states, 4 phases on a fresh install with the presentation, publication and quote proofs on: workspace with every card; presentation editor, saved and refused; publish review, live, history and one version; quote form, errors, received and the workspace card. The pages are used the way a merchant uses them (save, publish, request a quote); no other state is changed. 0 problems.
- Each view is captured at 320, 390, 768, 1280 and 1440 in light, dark and system, with reduced motion, and checked for one `h1`, no sideways scroll, contrast of at least 4.5, targets of at least 44px and banned wording. At 200% text (320, 390, 768, light): no sideways scroll and no word broken inside a heading, button or link. Keyboard path with a visible focus ring of at least 2px at 1280.

Before (main): legacy `6c114c4` recorded 36 findings (200% text); enabled `ad8ec65` recorded 34. All are headings broken inside a word. Eight of the legacy 36 are a hyphenated compound ("setup-down", "setup-malformed") that the first detector counted and the final one allows.

## Evidence (private, local)

Under the primary checkout's `.git/merqloom-handoffs/`:

- `dx-3b-shots-before-228aa1a45e42d7b8` and `dx-3b-shots-after-041d5ff498eb39f0` (8 legacy states)
- `dx-3b-enabled-shots-before-08347eaf764434f4` and `dx-3b-enabled-shots-after-041d5ff498eb39f0` (4 enabled states)
- the review gallery built from them with `scripts/visual-progress.mjs`

## Limits

- The before runs used a detector that checked headings only. The button and link check was added after a shot showed "Check assignment" breaking inside the word at 320 with 200% text; the old app was not re-run with it. The same view on the old app was looked at and does not break.
- Contrast, targets and keyboard checks are the capture spec's measurements, not an audit. No screen reader was used. Chromium only.
- The quote form was submitted only in the disposable stack with synthetic data. No real account, supplier, provider, payment or email was used.
- Visual approval is Xyrel's; nothing here records it.

## Rollback

Revert the pull request. It adds styles, one layout import, a test, a runner, a capture spec and this record; no data, migration, route or contract changes.
