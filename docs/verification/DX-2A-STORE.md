# DX-2a · The store in palette B, the wording sheet and one test-mode notice

Lane DX-S (Sonnet), branch `feat/dx-2-store`, from main `84fe1ef`. Code head `dc031a8`. Scope, as released by Opus: the store layout, catalog, product, cart, checkout, confirmation and support pages, the shared test-mode notice, the wording sheet and the 200%-text sideways scroll. Shopper and merchant sign-in are D2b. The account menu and the order pages wait for the Order history PR (#170).

**This PR changes how pages look. It needs Xyrel's approval of the screenshots before it merges.** Screenshots: 135 per set (5 widths × light, dark, system × 9 pages), in the handoff folder `.git/merqloom-handoffs/dx-2-shots-after-4931bc098af7` (after) and `dx-2-shots-before-3149f6fcc3c1` (before, main `84fe1ef`).

## What changed

| Path | Change |
| --- | --- |
| `app/components/site-palette.module.css` → `palette.module.css` | **Renamed** (git detects it at 77%). It is the shared palette scope, no longer only the site's. Added `--danger`, `--alert-surface` and `--focus-color` in the scope, and mappings so the shared store files that still read the old names (`--ivory`, `--muted-text`, `--edge-line`, `--brand-*`, `--font-brand`, `--radius-control`, `--radius-frame`) read palette B. D3 puts the block on `:root` and deletes the mappings with the sage palette. |
| `app/components/site-frame.tsx`, `site.module.css`, `globals.css`, `platform.module.css`, `start/start.module.css` | Import path or comment only, for the rename. |
| `app/store/layout.tsx` | Wrapper class `site store` (palette scope plus store). The header link "Studio" is now "Merqloom". `shop-palette` is no longer used under `store/`. |
| `app/store/store.module.css`, `transaction.module.css`, `shop-introduction.module.css` | Rewritten to palette B role names. Manrope 700 headings, pill actions, 14 and 24px surfaces, no hard-coded colour, no serif apart from the wordmark, no `color-scheme`. The confirmation is the teal band. The 200%-text fixes are in these files (below). |
| `app/store/test-mode-notice.tsx` | **New.** The one place that says the store is in test mode. Server component. Shows when `isSimulationCheckout()`, or when `also` is passed. Keeps the `data-simulation-notice` attribute the guarded specs read. |
| `app/store/page.tsx`, `[handle]/page.tsx`, `cart/page.tsx`, `checkout/page.tsx`, `checkout/checkout-form.tsx`, `confirmation/page.tsx` | Wording sheet 8.2: the inline "simulated" and "fictional" sentences are replaced by the shared notice, or by plain copy. Details below. |
| `scripts/dx-2-store.test.mjs` | New, 11 cases. |
| `scripts/dx-2-runner.mjs`, `scripts/dx-2-browser.js` | New lane runner and browser spec, derived from `dx-a-runner.mjs`, on the plain guest profile of `c6-runner.mjs`. |
| 12 existing specs | Assertion text only, except one test noted below. Table at the end. |

### Wording

| Where | Before | After |
| --- | --- | --- |
| Header link | Studio | Merqloom (next to the brand "Merqloom Store") |
| Catalog | in test mode "Orders are simulated. No charges or deliveries.", otherwise "Choose your items, then sign in to review your cart." | "Choose your items, then sign in to review your cart." always, plus the notice in test mode |
| Product | "Fictional product in a simulated store…" | the notice (also for `metadata.synthetic`, in any checkout mode) |
| Cart | "Your simulated order is ready to view.", "Keep this cart while we check your simulated order." and "Checkout from your account is not available yet." | "Your order is ready to view.", "Keep this cart while we check your order.", "This cart is saved to your account." |
| Checkout | simulated payment and result copy | "The payment could not be prepared for this total. Please try again.", "Review your details before placing your order.", "Keep this cart while we check whether your order was placed.", "We haven’t confirmed the result yet. Check the same cart to see whether the order was placed.", button "Check order status", shipping label "Shipping", and the notice once under the title |
| Checkout form | simulated copy | in test mode "Use test contact details and an address in the Philippines.", else "Enter your contact details and an address in the Philippines."; "Review the total before placing your order." |
| Confirmation | heading always "Test order confirmed"; "Order #N is confirmed. Payment and shipping are simulated: no charge or delivery will take place."; totals label "Simulated shipping" | "Test order confirmed" in test mode, "Order confirmed" otherwise; "Order #N is confirmed." plus the notice; totals label "Shipping" |

The notice reads: "**Test mode.** Orders placed here are tests. No payment is taken and nothing is delivered."

Left alone on purpose:
- `[handle]/page.tsx` still strips a `/^Fictional\s+/` prefix from seed descriptions. That is backend seed data. Opus: leave it, cleanup candidate for when real products replace the seed.
- `Simulated shipping` and `Simulated supplier shipping` stay as **backend shipping-option names** in `cart-native.ts` and the backend tests. They are not shown to a shopper.
- Not in this PR: `help/chapters.ts` (D3), `store/account/**` and the account menu (Order history PR, D2b), the order pages' "Payment and shipping are simulated." (taken by whichever of #170 and this PR lands second).

### The 200% text sideways scroll

Measured, not assumed. The runner sets `html { font-size: 200% }` and reads `scrollWidth - clientWidth` on six pages at 320, 390 and 768 px (18 pairs), naming the deepest elements that stick out.

| | Pairs that scroll sideways | Causes found |
| --- | --- | --- |
| Main `84fe1ef` (before run) | **11 of 18**, up to 156px | the brand row (57px on cart, support, account at 320), the add-to-cart label, the product fact rows (`dd`), the card price and title, the receipt rows and confirmation heading |
| This PR (final run) | **0 of 18** | |

Fixes, all in the store's own CSS: `.brand` and `.cardInfo` wrap; the card grid drops to one column when two no longer fit (`minmax(min(100%, 8rem), 1fr)`, small screens only); `.facts` uses `minmax(0, 1fr)` and breaks long words; the add-to-cart row is a wrapping flex row (quantity beside the button at 100%, stacked at 200%); the receipt layout uses `repeat(auto-fit, minmax(min(100%, 18rem), 1fr))` below the existing 760px rule; receipt total rows wrap; the confirmation heading may break a word as a last resort.

## Red first

`node --test scripts/dx-2-store.test.mjs` against `84fe1ef`: **0 of 11 passing, 11 failing**, for the right reasons (no `palette.module.css` and no notice component, old names and Georgia in the store CSS, the banned sentence in `store/page.tsx`).

For the 200% scroll and the notice spacing the red baseline is the **`--before 84fe1ef` browser run** (table above). The notice-spacing defect (`.store p { margin: 0 }` cancelled the notice's margin, so it sat on the heading) was found in the screenshots of run 5, then fixed, and a measured check (gap of 12px or more under the title) was added to `dx-2-browser.js` afterwards. That check has therefore only ever run green.

## Checks actually run

Offline, no network, pinned Node 22.23.4 (`mq-dxa:dependencies`, `--network none`):

| Command | Result |
| --- | --- |
| `node --test scripts/dx-2-store.test.mjs scripts/dx-1-landing.test.mjs scripts/merchant-quote-panel.test.mjs scripts/c6-journeys-api.test.mjs` | 93 of 93 pass |
| `pnpm --dir apps/storefront run typecheck` | exit 0 |
| `pnpm --dir apps/storefront run lint` | exit 0 (0 errors, 1 warning, already in `appearance.tsx`) |

On the disposable stack (`node scripts/dx-2-runner.mjs`, which takes `c5-heavy.lock`, uses only commits, runs the real backend, the production storefront and Chromium in one container on an internal network with no published ports, tmpfs PostgreSQL, and removes everything afterwards):

| Run | Head | Result |
| --- | --- | --- |
| `--before 84fe1ef` | spec from `dc031a8` | observations recorded, cleanup verified. 11 of 18 pairs scroll sideways at 200%. Old canvas `rgb(248,247,242)` and `rgb(27,32,30)` (the sage palette). |
| final | `dc031a8` | **PASS, exit 0.** Both phases, cleanup verified. |

What the final run checked, and what it found:
- **Matrix.** 15 contexts (320, 390, 768, 1280, 1440 × light, dark, system), each placing a guest test order through the nine pages: empty cart, catalog, product, cart, checkout, checkout with errors, review, confirmation, support. **Zero findings** for horizontal overflow, contrast, banned wording and the test-mode notice.
- **Contrast** is measured against what is painted behind each text node (`elementsFromPoint`, the same reading as `platform-browser.js`): 4.5, or 3 for large text.
- **Banned wording** in the rendered text: simulat, fictional, demo, synthetic, "not yet", "not available", "coming soon", Studio.
- **Notice gap**: 12px or more under the product title, at every width and theme.
- **200% text**: 0 of 18 pairs scroll sideways.
- **Switch against the OS**: the canvas is `rgb(251,250,245)` for Light and `rgb(13,25,23)` for Dark whatever the system says; System follows the system, tested on both a light and a dark OS.
- **Keyboard**: 15 stops on the catalog and 14 on the product page, each with a visible focus ring, none without.
- **No script**: the catalog is readable and the product page keeps its add-to-cart form.

Earlier runs that failed, kept for the record: run 1 used the wrong profile (checkout answered `error=service`); run 2 sold out the 12 seeded trays at the 13th order; run 3 reproduced the 200% scroll; run 4 left 4 findings; a repeat of the final run failed once at the image build because `deb.debian.org` did not resolve, before any of this code ran.

## Test data and limits

- **Test data boundary.** Disposable containers only. Fictional shopper `dx2-guest@example.test`, fictional address, simulated checkout. The seed holds 12 desk trays; the runner raises that disposable level to 500 once (`restock` step) so the matrix can place 15 orders. The screenshots therefore say "500 in stock", which is test data, not the seed.
- **Not covered by this run.** No signed-in phase: the account page was measured only at 200% text, the account menu and the order pages are not photographed. Shopper and merchant sign-in are D2b. The empty-cart and shop-feature pictures are still the seed product photographs (a decision for Xyrel: keep, or replace when real merchant imagery exists).
- **Not run by me.** `public-copy.test.mjs`, the full C6 run and the guarded browser specs that I edited need the heavy stack on the PR head; Opus runs them. I also did not run the old specs against the old copy to prove they fail, because the edit and its new assertion were made together.
- Elements inside the closed Account menu are skipped by the 200% diagnostic (they are not rendered). The menu itself is the Co-Engineer's file until #170 merges.

## Specs edited (old → new, text only unless stated)

| Spec | Old | New |
| --- | --- | --- |
| `cart-checkout.test.mjs` | `/Simulated shipping/` in the review; `/Check simulated order status/` | `/<dt>Shipping<\/dt>/` (the review now shows the label, not the option name); `/Check order status/` |
| `cart-checkout-browser-smoke.js` (2) | `/Payment and shipping are simulated/` | `/Orders placed here are tests/` |
| `mq104-store-browser.js`, `mq302-demo-browser.js`, `mq106-compose-smoke.mjs` | "Payment and shipping are simulated" | "Orders placed here are tests" |
| `c6-browser.js` | `review.includes('simulated')` | `review.includes('Test mode.')` |
| `c1-receipt-privacy-browser.js` (4), `c1-quiet-expiry-browser.js`, `c1-expiry-inflight-browser.js` | "Check simulated order status" | "Check order status" |
| `c1-buyer-ownership-browser.js` | `/Checkout from your account is not available yet/` | `/This cart is saved to your account\./` |
| `catalog-browser-smoke.js` | link "Merqloom Studio", then heading "Keep stock and orders in step." | link "Merqloom" (exact), then heading "Sell without holding stock." (the D1 landing `h1`) |
| `c6-journeys-api.test.mjs` | **The one logic change.** Asserted `data-simulation-notice` inline in the product page, keyed on `metadata.synthetic` and not on `isSimulationCheckout`. | Asserts `<TestModeNotice also={product.metadata?.synthetic === true} />` in the page, and `isSimulationCheckout() \|\| also` in the component. A synthetic product still says so in any checkout mode. Accepted by Opus. |

Also touched: `dx-1-landing.test.mjs` (three references to the renamed palette file).

## Rollback

Revert the PR. It has no migration, no data change and no dependency change; the palette rename and the notice component go with it.
