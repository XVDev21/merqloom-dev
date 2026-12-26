# F2 · catalog text cut off at 320px with 200% text

Released by `20261226-ASTRA-F2-F3-F4-START.md` (Xyrel approved; the accepted sequence is its last section). Branch `fix/f2-catalog-reflow`, based on main `c2f8676`. Finding F2 from QA-01 (#179, step "F2 · Catalog at 320px, 200% text", frame `account-27`).

## What was wrong

At 320px with text doubled, the featured block's eyebrow ("The desk collection"), heading, paragraph and the "Desk accessories" heading were cut off at the right edge; at 390px "Desk accessories" was too. Two causes in `store.module.css`:
- Below 650px the featured block's single `1fr` column cannot shrink under its widest word, and the block's own `overflow:hidden` hides the rest.
- The featured `h2` (clamp 2.4 to 4.8rem) and the catalog `h1` (clamp 2.6 to 4.6rem) double with the text size and outgrow a 280px column.

## What changed (`store.module.css` only)

- Narrow featured column: `minmax(0, 1fr)`.
- `.shopFeature > div { min-width: 0; overflow-wrap: break-word; padding: min(clamp(1.25rem, 4vw, 4rem), calc(5vw + .25rem)) }`: the padding is bounded, so it keeps its size at 100% text and stops growing with the text (at most 24px at 320px with 200% text, instead of 40px).
- `.store .catalogIntro h1 { overflow-wrap: break-word }`: a word that cannot fit wraps as a last resort instead of being clipped.
- **No cap on either heading.** Both keep their original `clamp()` sizes, so enlarged text enlarges them in full (WCAG 1.4.4). A first version capped them with `13vw` and then with rem-aware `calc()` caps. The review (Opus, and Astra's R1 on #187) showed the `13vw` cap froze them (41.6px at 320px for both 100% and 200% text), and my own capture showed a later `calc()` cap still clipped "Desk accessories" at 320px. Both caps were removed.

Computed sizes (measured in the browser; identical on main `c2f8676` and on this branch, so the enlargement is the uncapped baseline):

| Width | Catalog h1, 100% to 200% | Featured h2, 100% to 200% | Body text |
| --- | --- | --- | --- |
| 320px | 41.6 to 83.2px (2.0x) | 38.4 to 76.8px (2.0x) | 14 to 28px |
| 390px | 41.6 to 83.2px (2.0x) | 38.4 to 76.8px (2.0x) | 14 to 28px |
| 768px | 41.6 to 83.2px (2.0x) | 38.4 to 76.8px (2.0x) | 14 to 28px |

**Unavoidable wraps (reported, not clipped):** at 200% text the word "accessories" in the catalog heading does not fit a 280px or 350px column at 83px, so it wraps as "access / ories" at 320px and 390px. Nothing is cut off, hidden or scrolls sideways. At 768px nothing wraps.

`break-word` and not `anywhere` on the featured block: `anywhere` also shrank the action link's minimum width and "Explore" broke inside itself at 320px (caught by my own capture in an earlier run; frames kept).

## Tests first

`scripts/dx-2-store.test.mjs` evaluates the real CSS values of both headings and of the padding at 320, 390, 768, 1280 and 1440px with a 16px and a 32px root, and checks: sizes at 100% equal the original clamps; double text gives double size at 320, 390 and 768; the padding is unchanged at 100% and at most 24px at 320px with 200% text; the narrow column can shrink; wrapping is `break-word`. Red on the capped stylesheet (h1 51.2px against 83.2px expected at 320px with 200% text; no wrap rule on the h1), green now: 14 pass. One further case checks that the capture spec has the F2 phase.

## Checks run

Offline (Docker, pinned Node 22.23.4, `--network none`) at `f594b7c`, the final code head: dx-2-store 14, dx-2b-access 9, dx-3b-merchant 6, visual-progress 11, 0 failures; typecheck exit 0; ESLint on `src/app/store` clean. The image `mq-dxa:dependencies` had been removed by an earlier cleanup and was rebuilt from the Dockerfile's `dependencies` stage (frozen lockfile) for the test runner only. The full suite was not run.

Disposable stack, existing runner: `DX2_PHASES=f2 node scripts/dx-2-runner.mjs [--before <ref>]` (phase `f2` in `dx-2-browser.js`; the runner takes `c5-heavy.lock`, commits only, cleanup verified). Three views (catalog, catalog with filters, a product page) at 320, 390, 768, 1280 and 1440 in light, dark and system with reduced motion; at 320, 390 and 768 also with 200% text. Measured per view: sideways scroll, text cut off by the page or by a clipping box, words broken inside themselves, contrast, banned copy; computed heading sizes at 100% and 200%; at 1280 the keyboard path with a focus ring of at least 2px; the catalog with JavaScript off.

| | Before (main `c2f8676`) | After |
| --- | --- | --- |
| Catalog and filters, 320px, 200% | cut off: "The desk collection", "A place for the things you reach for.", "Keys, pens, loose change. Give the small", "Desk accessories" | nothing cut off; headings at 2.0x; "accessories" wraps |
| Catalog and filters, 390px, 200% | cut off: "Desk accessories" | nothing cut off; "accessories" wraps |
| 768px, 200% | fits | fits, identical frame |
| 100% text, 5 widths x 3 themes x 3 views (45), plus the 200% frames at 768 and the product page (5) | | 50 of 54 frames byte-identical; the 4 that differ are the clipped ones |
| Keyboard, no script | | focus ring on every stop; heading and search form present |

After: all findings 0, exit 0.

## F2-B · product facts wrapping (recorded, not fixed)

On the product page at 200% text, words break inside the facts list ("Birch", "Merchant stock", "240 × 160 × 25 mm") at 320, 390 and 768px. Nothing is cut off and nothing scrolls sideways, so it is not F2. Likely cause from the stylesheet (untested): `.facts div` keeps a label column of at least 6rem, which doubles with the text size. A fix would stack label over value on a narrow screen: a visual change to the product page that needs its own release and Xyrel's approval. The F2 spec records these words and does not fail on them. Example frames: `f2-product-{320,390,768}-light-text200.png` in the before folder.

## Evidence (private, local)

Under the primary checkout's `.git/merqloom-handoffs/`: `dx-2-shots-before-74b38108cab4` and `dx-2-shots-after-6fa4183af30a` (final, with the computed sizes), `dx-2-shots-before-e90772f09a71` (earlier before run), and earlier after runs kept as evidence: `d1fe2aeb38cd` (`anywhere` regression), `017f1ec26573` (the `13vw` cap, rejected), `170b9aa78888` and `02e0367effde` (`calc()` caps). The gallery is built from the first two with `scripts/visual-progress.mjs`.

## Limits

- Chromium only; no screen reader. Text scaling is unchanged: headings and body text enlarge in full; a long word wraps at the extreme.
- At widths and text sizes not measured here (for example 200% at 1280px, or 300%) nothing is claimed.
- The gallery page was not opened in a browser (the extension was not connected); its references were checked on disk.
- Visual approval is Xyrel's; nothing here records it.

## Rollback

Revert the pull request. It changes four lines of one stylesheet, a test, the capture spec and this record; no data, route, migration or contract changes.
