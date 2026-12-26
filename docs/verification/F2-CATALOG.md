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

## R2 · the filters at large text (Opus and Astra on #187)

At 768px with 200% text the search label printed over the Collection label and the search field sat under the collection select; the same at 651px. It was already on main (identical in the before run); my first detector measured clipping and broken words, not overlap, so it had scored 0.

**Cause (stylesheet and measured boxes):** `.filters` is `minmax(0,1fr) minmax(12rem,.45fr) auto`; 12rem is 384px at 200% text, which left the search column about 150px, and the field inside its label (a grid whose column was `auto`) was wider than that and ran under the select.

**Fix (`store.module.css`):**
- `.filterFields { container: filters / inline-size }` and two container steps in **rem**, so larger text reflows earlier: below 34rem the filters take the layout a phone already had (two columns, Apply and the links on their own row); below 17rem one column.
- `.filters label { grid-template-columns: minmax(0, 1fr) }`: the field shrinks with its label.
- At normal text nothing changes above 650px (the 34rem step is wider than the filters can be there) and the phone layout is the same: 320px normal is 17.5rem, so it stays at two columns.

**Tests first.** `dx-2-store.test.mjs` case "the filters reflow by the room they have, in rem, and a field shrinks with its label": red before the fix, green after (15 pass). Browser regression, added before the fix and run against the unchanged R1 stylesheet (red), then against the fix (green). It measures, for the filters view at 5 widths x 3 themes, at 320/390/650/651/768/1280/1440 with normal and 200% text, and after real use: label text boxes that intersect (measured from the text itself, even when a label's cell has collapsed), sibling controls that intersect, click targets covered at any of 5 points, controls outside the screen. It then uses the filters at 768 and 320 with 200% text: clicks the search box, types, chooses a collection, Apply, checks the filtered page, Clear filters, and the keyboard order and Enter; and submits the search at 768 with 200% text with JavaScript off.

| Check at 200% text | R1 stylesheet (red) | Fix (green) |
| --- | --- | --- |
| 768px and 651px: label text overlap | "Search products" overlaps "Collection" | none |
| 768px and 651px: controls overlap | "q" overlaps "collection" | none |
| 768px and 651px: click target "q" | covered at 3 of 5 points | reachable |
| Real click on the search box at 768px | timed out after 5s | works |
| 320, 390px | no overlap (two columns of about 130px at 320px) | one column, no overlap |
| Search, collection, Apply, Clear filters (768 and 320) | search box not clickable at 768 | applied `?q=tray&collection=...`, then cleared |
| Keyboard order | q, collection, Apply | q, collection, Apply, Enter applies |
| No script, 768px, 200% | applies | applies |

Two spec corrections made along the way, kept visible: the first label check did not fire in the first red run because it skipped labels whose cell was narrower than 1px (Astra's diagnosis; after the change the check fired in the red run); and a "Clear filters" link that wraps over two lines was wrongly reported as covered because its bounding box includes other text (it is now tested on its first line box).

**Frames.** Against main `c2f8676` at normal text, the 45 frames (3 views x 5 widths x 3 themes) and the 3 product 200% frames are byte-identical (48 identical); the 6 that differ are the catalog and filters views at 200% at 320, 390 and 768px. Against R1 `96011bf` 50 are identical; the 4 that differ are the filters (and the catalog at 768) at 200% text, which is the change.

**How the runs were made.** The runner's Docker build could not install `@playwright/cli` (npm ECONNRESET from inside containers, 3 attempts, while the host reached the registry; no Docker or network settings were changed). Astra supplied a temporary overlay runner: `/tmp/mq-f2-npm.BdObKmqP/dx-2-offline.mjs`, with the Playwright packs from a host `npm pack` and `SHA256SUMS`. I verified the checksums (4 OK), that `scripts/dx-2-runner.mjs` is blob `6786ec80e6f17bcb1503b22bc08f4225926be609`, and that the diff is exactly three lines (the working directory, the offline build context, and `npm install --offline --global` of the packs under `RUN --network=none`). Nothing in the repository's runner was edited. Commands: `DX2_PHASES=f2,f2filters node <overlay> --before 12e39cf` and `DX2_PHASES=f2filters node <overlay> --before 12e39cf` (red, observations only, spec from the head at the time), then `DX2_PHASES=f2,f2filters node <overlay>` at `ed30b60` (green, exit 0, 0 findings, cleanup verified). Offline tests at `ed30b60`: dx-2-store 15, dx-2b-access 9, dx-3b-merchant 6, visual-progress 11, 0 failures; typecheck 0; ESLint on `src/app/store` clean.

**Not done / limits:** Chromium only. 200% text is simulated by setting the root font size (the same way for before and after), not by the browser's own text-size setting. The reflow thresholds are in rem inside a container query; I have not measured in Firefox or Safari. Product-page facts wrapping (F2-B) and the cart amount splitting "PHP 970.00" (F2-C) remain separate.

**Evidence folders (private, local, under the primary checkout's `.git/merqloom-handoffs/`):** red `dx-2-shots-before-adb33f7e61b9` (f2 and f2filters on R1 CSS) and `dx-2-shots-before-6848e591c5a9` (f2filters on R1 CSS, final spec); green `dx-2-shots-after-6a6fa2a4f64d`; main baseline `dx-2-shots-before-74b38108cab4`; the earlier R1 folders listed above stay as evidence.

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
