# F2 · catalog text cut off at 320px with 200% text

Released by `20261226-ASTRA-F2-F3-F4-START.md` (Xyrel approved; the accepted sequence is its last section). Branch `fix/f2-catalog-reflow`, based on main `c2f8676`. Finding F2 from QA-01 (#179, step "F2 · Catalog at 320px, 200% text", frame `account-27`).

## What was wrong

At 320px with text doubled, the featured block's eyebrow ("The desk collection"), heading, paragraph and the "Desk accessories" heading were cut off at the right edge; at 390px "Desk accessories" was too. Two causes in `store.module.css`:
- Below 650px the featured block's single `1fr` column cannot shrink under its widest word, and the block's own `overflow:hidden` hides the rest.
- The featured `h2` (clamp 2.4 to 4.8rem) and the catalog `h1` (clamp 2.6 to 4.6rem) double with the text size and outgrow a 280px column.

## What changed (`store.module.css` only, four lines)

- Narrow featured column: `minmax(0, 1fr)`.
- `.shopFeature > div { min-width: 0; overflow-wrap: break-word }`.
- Both headings: `font-size: min(<the existing clamp>, 13vw)`.

At 100% text the cap is never reached at any width, so nothing changes (below). At 200% text the two headings stop at 13% of the screen width, which is no smaller than their 100% size at 320px and 390px (the cap equals the catalog heading's 100% size at 320px); body text, links and the filters still scale with the text size.

`break-word` and not `anywhere`: my first after run used `anywhere`, which also shrank the action link's minimum width, and "Explore the desk tray" broke inside "Explore" at 320px. The capture's own detector caught it (10 findings), I looked at the frame, changed the test first (red on `anywhere`), and fixed it. That run's folder is kept as evidence.

## Tests first

`scripts/dx-2-store.test.mjs`: two cases (narrow column and last-resort wrapping; the two heading caps with the usual clamp inside) failed on the old stylesheet and pass now, plus one case that the capture spec has the F2 phase. Result: 14 pass.

## Checks run

Offline (Docker, pinned Node 22.23.4, `--network none`): at `56f85e0`, which has the final code: dx-2-store 14 pass, typecheck exit 0, ESLint on `src/app/store` clean. At the earlier `1b77e52` (before the `break-word` change, which touches the same stylesheet): dx-2b-access 9, dx-3b-merchant 6, visual-progress 11, 0 failures. Those three were not re-run at the final head, because the stack runner removes its images in cleanup and `mq-dxa:dependencies` was gone locally; rebuilding it needs network pulls. Commits after `56f85e0` change only this record. The full suite was not run.

Disposable stack, with the existing runner: `DX2_PHASES=f2 node scripts/dx-2-runner.mjs [--before <ref>]` (new phase `f2` in `dx-2-browser.js`; takes `c5-heavy.lock`, commits only, cleanup verified). Three views (catalog, catalog with the filters open, a product page) at 320, 390, 768, 1280 and 1440 in light, dark and system with reduced motion; at 320, 390 and 768 also with 200% text. Each is measured for sideways scroll, text cut off by the page or by a clipping box, words broken inside themselves (a run over 24 characters may break), contrast and banned copy; at 1280 the keyboard path with a focus ring of at least 2px; and the catalog with JavaScript off (heading and search form).

| | Before (main `c2f8676`) | After |
| --- | --- | --- |
| Catalog and filters, 320px, 200% | cut off: "The desk collection", "A place for the things you reach for.", "Keys, pens, loose change. Give the small", "Desk accessories" | fits, nothing cut off |
| Catalog and filters, 390px, 200% | cut off: "Desk accessories" | fits |
| 768px, 200% | fits | fits |
| 100% text, 5 widths x 3 themes x 3 views | 45 frames | the same 45 frames are byte-identical to the before frames |
| Keyboard, no script | | focus ring on every stop; heading and search form present |

Result after: all findings 0, exit 0.

## F2-B · product facts wrapping (recorded, not fixed)

On the product page at 200% text, words break inside the facts list ("Birch", "Merchant stock", "240 × 160 × 25 mm") at 320, 390 and 768px. Nothing is cut off and nothing scrolls sideways, so it is not F2. Likely cause from the stylesheet (untested): `.facts div` keeps a label column of at least 6rem, which doubles with the text size. A fix would stack label over value on a narrow screen: a visual change to the product page that needs its own release and Xyrel's approval. The F2 spec records these words and does not fail on them. Example frames: `f2-product-{320,390,768}-light-text200.png` in the before folder.

## Evidence (private, local)

Under the primary checkout's `.git/merqloom-handoffs/`: `dx-2-shots-before-e90772f09a71`, `dx-2-shots-after-017f1ec26573` (final), `dx-2-shots-after-d1fe2aeb38cd` (the first after run, with the `anywhere` regression), and the gallery built from the first two with `scripts/visual-progress.mjs`.

## Limits

- Chromium only; no screen reader. The cap trades some heading growth under zoom for no cut-off text; actual text scaling of body copy is unchanged.
- At widths and text sizes not measured here (for example 200% at 1280px, or 300%) nothing is claimed.
- The gallery page was not opened in a browser (the extension was not connected); its references were checked on disk.
- Visual approval is Xyrel's; nothing here records it.

## Rollback

Revert the pull request. It changes four lines of one stylesheet, a test, the capture spec and this record; no data, route, migration or contract changes.
