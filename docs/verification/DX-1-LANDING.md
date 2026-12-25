# DX-1 · Landing page, start-selling pages and the shared site frame

Lane DX-S (Sonnet), branch `feat/dx-1-landing`, from main `67a04fc`. Code head `86f4024`. Scope: the design approved in [DX-0-BRIEF.md](../design/DX-0-BRIEF.md) (Xyrel approved palette B and the brief's recommendations on 2026-12-25) for `/`, `/start`, `/start/merchant` and `/start/supplier`. The store, sign-in, merchant screens, preview, help and our Admin extensions are DX-2 and DX-3 and are not touched.

## What changed

| Path | Change |
| --- | --- |
| `apps/storefront/src/app/page.tsx`, `platform.module.css` | Rebuilt. Full-width bands at 94rem, hero with one primary action, story, three reasons with drawings, three steps, features, trust, offer (only with terms), questions, closing band, footer. |
| `app/start/page.tsx`, `start/merchant/page.tsx`, `start/supplier/page.tsx`, `start/start.module.css` | New. `/start/supplier` has no Apply button until DX-P's `/start/supplier/apply` exists, so no link is dead. |
| `app/components/site-frame.tsx`, `site-header.tsx`, `site-menu.tsx`, `site-footer.tsx`, `site-content.ts`, `site.module.css` | New shared frame. The header lies over the first band. The small-screen menu is a native `<details>` side panel (works without script; script adds Escape and a tap on the scrim). |
| `app/components/site-palette.module.css` | New. Palette B as one `.site` scope of `light-dark()` pairs. It sets no colour scheme, so the Light, Dark and System switch on `<html>` reaches it. The old global names (`--ivory`, `--muted-text`, `--edge-line`, `--brand-mist`, `--brand-emerald`) are mapped so the shared Appearance control follows. |
| `app/components/illustrations/*` | New. Hero order route, hand-over, one list, operator checklist, order timeline, three step glyphs. In-code SVG; titles and descriptions are labelled; the finished drawing is the state without a loop. |
| `app/globals.css` | Added structure tokens only (`--font`, `--step-0..4`, `--space-1..9`, `--radius-s/m/l/pill`, `--motion-base`, `--ease`, `--measure`, `--gutter`). **No existing value changed.** |
| Deleted | `components/studio-menu.tsx`, `studio.module.css`, `components/platform-menu.tsx` (no importer remains). |
| `scripts/dx-1-landing.test.mjs` | New, 22 cases. |
| `scripts/merchant-quote-panel.test.mjs` | The landing cases moved out; the C3 claims test now covers `/onboarding/quote` only. |
| `docs/conversion/CLAIMS_REGISTER.md` | 73 C3 entries for `/` retired (history keeps them); new section "DX-1 Landing and start-selling pages" with 162 entries. |
| `scripts/platform-browser.js`, `scripts/public-copy.test.mjs` | Updated to the new page, and a theme-switch check added. Both need a live stack; see "Not run". |

Decisions taken inside the brief's room (Opus ruled the first one on 2026-12-25):
- The palette lives in one scope, not on `:root`, because `--ink`, `--surface` and `--action` already exist with the old purple values and about 130 rules on store, merchant, help and preview pages read them. DX-2 and DX-3 move each page group to the new names and then retire the old values, each behind its own screenshot approval.
- "Why Merqloom" has three reasons, not four. The first reason of the brief is the story section directly above it.
- No catalogue photographs are used. They show the fictional seed products, and the brief forbids that wording; a caption naming them would still imply Merqloom shops sell them. Real crops of the merchant screens need the app with data and belong to DX-3.
- The header keeps the honest label "Merchant sign-in" until DX-A makes `/sign-in` shopper-first.
- The menu panel is a disclosure, not a `<dialog>`: it works without script, but focus is not trapped and the page behind is not inert.

## Red first

`node --test scripts/dx-1-landing.test.mjs` against main (after `67a04fc` merged): **1 of 22 passing, 21 failing** (the one pass is the unchanged one-action rule). Failures included `.platform { color-scheme }` in the stylesheet, the demo and "not available yet" wording, and the missing sections, routes and claims.

## Checks actually run

All in the pinned Node 22.23.4 image with `--network none`, reusing the Compose dependency image (same `pnpm-lock.yaml` hash as main). Source copied in from the worktree; nothing published.

| Check | Result |
| --- | --- |
| `node --test scripts/dx-1-landing.test.mjs scripts/merchant-quote-panel.test.mjs` | **47 of 47 pass** (22 new, 25 remaining quote cases). The quote file was 36 of 36 on main before 11 landing cases moved out. |
| `pnpm run typecheck` (storefront) | exit 0 |
| `pnpm run lint` (storefront) | exit 0, 0 errors, 1 warning that is not mine (`components/appearance.tsx`, `react-hooks/set-state-in-effect`, already recorded in C3) |
| `node --check` on `platform-browser.js` and `public-copy.test.mjs` | both parse |
| `pnpm run build` (storefront), then `next start`, in a throwaway offline container with Chromium | build exit 0; `GET /` 200 |
| Renders | 4 pages × light, dark, system × 320, 390, 768, 1280, 1440 = 60 full-page shots, reduced motion so each drawing is in its finished state. **No horizontal overflow in any of the 60.** |
| System follows the OS | With the OS dark, System renders match Dark; the only pixel difference is the Appearance icon (monitor against moon), 20 of 20. |
| Switch against the system | On all four pages, with the OS light and again dark: System follows the OS, Dark wins over a light OS, Light wins over a dark OS, and no element sets its own colour scheme. **Before:** the same run on main, with Dark chosen on a light OS, stayed light (`before-landing-chose-dark-system-light-1440.png`). |
| 200% text at 320 and 390 | no overflow, 4 pages |
| Keyboard | 24 to 31 focus stops per page, every stop shows a ring of at least 2px |
| Reduced motion | 0 running animations on all four pages |
| Motion allowed | loops run on `/`, `/start` and `/start/supplier`; after scrolling the whole page every revealed part is fully visible |
| No script | content present and the menu opens as a panel on all four pages |
| Contrast | computed from the tokens inside the unit test, both appearances: ink ≥ 7, muted ≥ 4.5 on canvas and surface, accent ≥ 4.5, button text ≥ 4.5, control edge ≥ 3, hero ink and muted ≥ 4.5 on all three hero stops, hero button text ≥ 7 |

The 64 browser lines are in `checks.txt` in the shot folder.

## Contrast checker: overlay backdrop

**Finding.** `platform-browser.js` `backdrop()` took the first opaque background walking up from the element. The header is absolutely positioned over the hero band and is not inside it, so its ancestors are the page canvas. In light mode that is `#fbfaf5` under pale header text (`#f4faea`): contrast 1.02. In dark mode the canvas is dark, so the same links passed by accident. Every finding in my reproduction was a header control (Appearance, Merchant sign-in, Start selling, Menu, the wordmark and the page nav).

**Was it real?** No. The pixels behind the header controls were measured: every header control was screenshotted with its text and borders made transparent, and the worst pixel against the real text colour was taken. Across 4 pages, light, dark and both system modes, 5 widths (80 control sets): **lowest 4.86** (`Start selling`, `/start/merchant`, light, 1280); none below 4.5. The hero text colours are also checked against all three gradient stops in `dx-1-landing.test.mjs`.

**Change (checker, not page).** `backdrop()` now uses the first opaque background under the element's centre, topmost first (`document.elementsFromPoint`), skipping the element's own descendants (its text) and counting its own background. It is used only when the element is itself in that stack, meaning it is painted there. Otherwise, and for any element it cannot place, it falls back to the old ancestor walk. The element is scrolled to the centre first so the point is in the viewport, and the scroll is reset. Nothing is excluded.

**One more case found on the way.** The skip link is hidden with `clip-path: inset(50%)`, which also removes it from hit-testing, so a first version read the hero under it (1.70). Hence the "painted there" condition. When shown on focus it has its own `--surface` background, which the fallback measures.

**Evidence** (offline built app, the same backdrop code as the spec, saved under `contrast/` in the shot folder):

| Run | Old backdrop | New backdrop |
| --- | --- | --- |
| #169 head, 4 pages, light, dark, system (both OS), 5 widths, 4,100 rows | 200 findings, all header | **0** |
| Same with reduced motion, so the 480 below-fold rows that wait on a scroll reveal are measured too (4,580 rows) | 200, all header | **0** |
| main `67a04fc` landing, 1,284 real rows | 0 | 0; the two backdrops agree on **all** rows |

Fault controls injected into main's page, 20 combinations each (4 modes × 5 widths), so a clean page cannot make the comparison trivially equal:

| Control | Old flags | New flags |
| --- | --- | --- |
| A: pale grey text in the page flow (a fault in light modes only) | 10 | 10 |
| B: overlay text coloured exactly like whatever is painted behind it (zero contrast) | 10 | **20** |
| C: clipped link, readable on its own background | 0 | 0 |
| D: clipped link whose text equals its own background (a real fault) | 20 | 20 |

So the new backdrop only changes the overlay case, and there in both directions: it clears the header's false findings and catches overlay faults the ancestor walk passes. The `elementsFromPoint` hit test ignores `pointer-events: none` elements and reads background colour only, not gradients; both limits are the old checker's too.

**Not shown:** the other pages the spec visits (onboarding, quote, store, merchant). They were not run here; any overlay on them is now measured against what is painted. The guarded `platform-browser` run on the pushed head is the check for those.

## Screenshots (not committed)

`~/merqloom-dev/.git/merqloom-handoffs/dx-1-shots-r1/`: `before/` (main, `/` only: 15 matrix shots and the two against-the-system shots), `after/` (60 matrix shots and eight against-the-system shots), and contact sheets `sheet-<page>-<width>.png` (before, before dark where the page existed, then after light, dark, system), `checks.txt`, `overflow.txt`. Limit: the Chromium image has no Georgia, so the wordmark appears in DejaVu Serif in every shot, before and after.

## Not run, and why

- `scripts/public-copy.test.mjs` and `scripts/platform-browser.js` need a live storefront and the guarded runner. I did not run them myself; I parse-checked them. Opus ran both at head `35ca234`: `public-copy` 8 of 8, the full C6 run exit 0, and `platform-browser` exit 1 on 196 contrast findings in its first phase (see the next section).
- `pnpm test` (the full suite) and the C6 journeys: not run on the owner host, by rule.
- The new test file is not listed in `package.json`'s `test` script (it needs the installed storefront dependencies, like the quote panel test, which the guarded runner runs). Wiring it into the runner is Opus's.
- No screen reader, no real phone, no 400% zoom, no Safari or Firefox.
- No taste-inspector run on the built page (it ran on the D0 prototype only).
- The signed-in header and the quote-proof page were rendered by the unit tests and checked in markup, not screenshotted.
- Pages outside DX-1 were not rendered: nothing in them changed, because no existing token or stylesheet value changed.

## Rollback

Revert the PR. The old landing page, `studio.module.css` and `platform-menu.tsx` return. Nothing in the backend, the store or the merchant screens depends on this change.

## Follow-ups

- DX-P: add the Apply action to `/start/supplier` when `/start/supplier/apply` exists.
- DX-2 and DX-3: move each page group to the palette, delete the old tokens and `shop-palette.module.css`, add the account menu, apply the wording sheet to the store, checkout, confirmation, order and help copy.
- The brief's illustration set I6 (footer texture) is a CSS dot grid; I5 step glyphs are static (the reveal does the entrance).
