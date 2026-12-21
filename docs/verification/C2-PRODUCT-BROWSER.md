# C2-Products P1-U · operator-assisted product guidance, browser journey · 21 December 2026

Release: C2-Product START (Astra, relayed for Xyrel, 21 December 2026). Writer: Claude Sonnet. Base `e0da0f2adfd80790fb55d4b1e241909996318291` (abbreviated `e0da0f2` below). Contract: `docs/handoffs/C2-PRODUCT.md`. This branch adds the `ProductGuide` component, the empty-preview guidance, their unit tests, the browser specs, this record and four captures.

This is disposable readiness evidence only. It is not a commercial sign-off, publication or pilot acceptance. The merchant prepares a request for their existing operator. Nothing is sent by the page, and no native Admin address, origin or credential is shown on any merchant surface.

## Accepted run

One run of Opus's guarded runner (run 7). Its own record, including the runner and boundary stages, is in Opus's P1-S documentation.

| Input | Revision |
| --- | --- |
| Harness | `fafbb33` |
| App (integration, Astra) | `a7916081cab57ee696689b15781bb3d99c7f28b6` |
| Browser specs and components (this branch) | `bcddc7bcbe504bc36464b165dca33f241b5adc73` |

Passed in that run: prepare with all units on both overlays (including `merchant-product-guide.test.mjs` and Astra's panel test that compiles the real guide), the C2-I HTTP stage, the presentation API, the P1 boundary stages S-1 to S-9, the C2-I browser journey 8/8 and the C2-P journey 16/16 on the converted legacy specs, and the 22 P1 phases below. The runner reported verified cleanup. Real Next production and Medusa with native Admin ran on an internal network behind a counting proxy, and Chromium drove the pages. The storefront ran with the account-USD flags, the disposable publishable key and `MERQLOOM_MERCHANT_ADMIN_ORIGIN` set as an adversarial input, except in `guide-env-unset`.

## Failing baseline

The same runner against `e0da0f2` with no candidates (harness `c0fd0883`) exited 1 at `suite on`. The inverted legacy test "the next step asks the operator for a first product, with no Admin destination" failed because the base workspace still showed the old Products guidance with a `/app/products` link. The browser and boundary stages did not run on the base, so this is failing-first evidence for the HTTP contract only. My browser phases have no base failure of their own.

## Phases

All phases run in one persistent browser session in this order. Preparation per phase is in Opus's record.

| Phase | What the browser checked |
| --- | --- |
| guide-product | Next step is Products with the operator explanation, "No product has been added yet." and no Create, Open or Manage wording. "Ask your operator" heading, the lead line once, the PRODUCT_REQUIRED request once, one click selects exactly the request, no control inside the guide, no Admin destination, no publishing in the next-step card or in any control. Refresh checks reads setup again and keeps one request. The valid-empty preview explains the unmet prerequisite, points to Back to setup, shows only the short privacy sentence and no template. Back to setup returns to the guide |
| guide-nojs | The same setup and preview pages without JavaScript |
| guide-matrix | Setup and preview with System, Light and Dark against light and dark systems at 320, 390, 768, 1280 and 1440: no overflow and text contrast 4.5:1. 200% text at 320, 390, 768 and 1280. Reduced motion. The keyboard reaches Refresh checks and every focus ring is visible |
| guide-env-set, guide-env-unset | Normalized HTML of the workspace, editor and preview with the Admin origin variable set is identical to the HTML with it unset (action ids, hashes and React ids normalized). The Admin matcher finds nothing in either |
| guide-draft | Draft only: DRAFT_ONLY request, matching empty-preview explanation, and the draft product's page is a confirmed 404 (HTML, private no-store, "Product not found", a link back to the catalog, no product details). A second browser is left on this page |
| guide-price | After the operator publishes, Refresh checks in the held page advances it from DRAFT_ONLY to PRICE_MISSING_USD |
| guide-unmanaged, guide-backorder, guide-nostock, guide-location, guide-source, guide-region | One reason each: STOCK_UNMANAGED, STOCK_BACKORDER, STOCK_NONE, STOCK_NO_LOCATION, SOURCE_NOT_DIRECT and REGION_NOT_PH_USD. Exact lead line and request once, selectable, refresh stable, and the empty-preview explanation and pointer for the same reason |
| guide-shipping | SHIPPING_NONE_PH: exact request, with Delivery settings as the next step and a populated preview |
| guide-preview | Populated preview: the exact privacy sentence "Your shop introduction is private. Products shown here are already published and may be visible to buyers." once, Desk Tray with Natural USD 12.34 and Walnut USD 18.50, no request template. The published product's page, read by a fresh buyer browser, shows the heading Desk Tray |
| guide-unpublished | After the operator unpublishes, the held preview becomes valid-empty with the short sentence only, and the withdrawn product's page is a confirmed 404 |
| guide-failures | Presentation and preview 503 and malformed: failure states with Try again, and no guidance, no shop data and no privacy notice. The setup guide returns after the proxy recovers |
| guide-setup-down, guide-setup-malformed | Setup unavailable or malformed: the retry page, Edit shop name, and no request or shop data |
| guide-operator-context | The merchant browser is sent to the Admin login. A separate browser signs in as the operator and opens Products and Inventory, and cannot reach the merchant workspace. The merchant page stays free of Admin after the operator signed in |
| guide-expired | Expired workspace, editor and preview show only the expired notice and no guidance. Signing in again restores at most one request |
| guide-revoked | After native revocation the three pages fail closed with no request, shop data or editor. A waiting applicant sees nothing |

Every phase also records the request, header and serialized-page Admin check: no request to the Admin origin or to `/app` or `/admin`, no request leaving the storefront origin, no Admin address in a `Location`, `Link` or `Set-Cookie` header, no Admin destination in the document or its serialized data, and no merchant-visible word "Admin". The matcher has positive controls and framework-asset controls (`/_next/static/chunks/app/` is not Admin). The three legacy specs (C2-U1, C2-I-T and C2-P) were converted to the same exposure checks and passed in the same run.

## Earlier runs

| Run | Harness | Result | Cause and change |
| --- | --- | --- | --- |
| Base | `c0fd0883` | failed at `suite on` | Failing baseline above |
| 1 | `c0fd0883` | failed at `suite on` | Runner: the request text also appears in Next's inline RSC script, so a raw count gave 3. Counted in visible markup only (`e925930`) |
| 2 | `e925930` | failed in the P1 block | Runner: the `both-admin-unset` storefront profile put env's `-u` after the assignments, so it never started (`c1d85413`) |
| 3 | `c1d8541` | failed at guide-product | My spec: a bare "Publish" over the whole page matched the checklist's own "Publishing" row and "These checks do not publish your shop". Scoped to the next-step card and controls (`3615d5e`). The "3 findings" were one real finding plus my surface and diag evidence lines |
| 4 | `c1d8541` | failed at guide-draft | Runner: the P1 profile had no publishable key, so `hasPublishedProduct` threw and the proxy fell through to a generic 200. My tightened check refused it. Profile `both-retail` (`dd960c7`) |
| 5 | `dd960c7` | failed at guide-preview | Runner: with the key but no account mode the checkout currency was PHP, so the product page showed "temporarily unavailable". Profile now carries the account-USD flags (`fafbb33`) |
| 6 | `fafbb33` | failed at guide-preview | A direct request in the signed-in merchant context returned a 200 without the title. Cause not found. The published control now navigates as a fresh buyer, as C2-P public parity does, and reports retail facts on failure (`bcddc7b`) |
| 7 | `fafbb33` | passed | |

## Captures

In [c2-product-browser](c2-product-browser/), from run 7. All data is synthetic: a made-up shop name and request text. No account email, password or Admin address appears. Only four phase captures were reserved, so the other reasons and the empty previews have no capture; their text is asserted in the phases.

| File | Shows |
| --- | --- |
| product-390 | Setup page at 390 with the Products step and the selectable request, light |
| product-320-dark | The same page at 320, dark |
| product-1280-dark | The same page at 1280, dark |
| product-200-320 | 200% text at 320 |

## Limitations and open points

- Chromium only. Synthetic identities, shop and catalog states. No live tenant, provider or retained data. Hosted CI does not run this journey.
- SHIPPING_PRICE_NOT_USD had no browser phase in P1, because no disposable fixture produced that state. P1-H below adds it.
- The request is selectable by one click (`user-select: all`) but is plain text, not a control, so it is not in the keyboard tab order. A keyboard or screen-reader user reads it as ordinary text and can select it with the usual commands. This follows the contract, which allows no copy button or other control.
- `product-200-320` shows the shop name "Northlight Studio" breaking inside a word at 200% text and 320 wide. That heading belongs to the existing workspace layout, not to the guide, and the overflow and contrast checks still pass.
- The setup card's tinted background uses `:has()` in Astra's CSS, which needs a current browser (Chrome 105, Safari 15.4, Firefox 121). It is a visual enhancement. The text, selection and order do not depend on it.
- Run 6's direct request in the signed-in context returning a 200 without the title is unexplained. The fresh buyer navigation passes. Recorded as a limitation, not resolved.
- Finding counts in the spec's error header include its own evidence lines (the surface snapshot and the diag line), so "3 findings" can mean one real finding. Inherited from the C2-P spec.
- Missing-product checks rely on `hasPublishedProduct` confirming absence. Outside a profile with the publishable key and account mode the page falls through to a 200, and the spec reports that as an unconfirmed absence rather than passing it.
- The reasons PRICE_REQUIRED and STOCK_REQUIRED (waiting states) and the fallback explanation have no request and no pointer by design. They are covered by the panel unit test, not the browser.
- Operator contact, response time and any send-to-operator action remain open product decisions and are not decided here.

## P1-H hardening (P1-H-U) · 21 December 2026

Release: `20261221T0800Z-C2-PRODUCT-P1H-START.md` (Opus acting for Astra, with Xyrel's approval recorded in the acting record). Branch `feat/c2-product-hardening-ui`, base main `1b3cf60b7520acf5de3e43b7cb8e744733267037`. No contract, wire, copy or decision change.

### Accepted run (H2)

| Input | Revision |
| --- | --- |
| Runner | `3b6b822` |
| App (no change, main) | `1b3cf60b7520acf5de3e43b7cb8e744733267037` |
| Browser specs and CSS (this branch) | `69bec414462be33d8e0b729972cc8ecab34927da` |

Exit 0 with verified cleanup. The HTTP, presentation API and boundary stages passed, C2-I browser 8/8, C2-P browser 16/16, and P1 browser 23/23 including the new `guide-shipping-php`. The only change after the run is this record, which is documentation, so H2 remains the browser evidence for the branch head.

### What changed

| Task | Change | Where it is checked |
| --- | --- | --- |
| U-1 | `setup-panel.module.css`: `@supports not selector(:has(*))` gives every next-step card the surface and border, so the request keeps its own block when `:has()` is unsupported | Every `guide()` asserts the request and its card have different backgrounds (Chromium, with `:has()`) |
| U-2 | `preview.module.css`: the preview text uses the brand face, and from 64rem the shop's words sit beside the catalog in a two-column grid. `preview-shell.module.css` (reassigned by Xyrel for P1-H, CSS only): toolbar and notices use the brand face, and a notice heading is a page title (Georgia, up to 2.25rem, line height 1.2). No copy change | `guide-preview`: brand face on text and toolbar, no sideways scroll at 768, 1280 and 1440, the shop's words beside the catalog from 1024 and above it below. `guide-revoked`: the access-lost heading is at most 40px with a line height of at most 1.3 |
| U-3 | `guide-shipping-php` before `guide-shipping`, on Opus's `kit-p1-shipping-php`: an eligible product (P1 Lamp, USD 12.00) and a Philippine delivery option priced only in PHP. Next step Delivery settings, the exact SHIPPING_PRICE_NOT_USD request, a populated preview with no template, and no SHIPPING_NONE_PH request. The spec's error header now counts real findings and says the evidence lines follow | The phase itself |

`presentation-form.module.css` was reserved and not changed.

### Captures

The new captures stay private in the dated handoff directory `c2-product-captures-ebbc2b7e85510226` (guide-preview/preview-1440 and guide-revoked/revoked-preview-1280). The P1-H START reserves no capture path, and the earlier decision to keep four captures covers only the four P1 files. Synthetic data only.

### Limitations and open points

- The `:has()` fallback is not exercised in a browser. Chromium supports `:has()`, so the `@supports not selector(:has(*))` rule never applies there. It was checked for syntax only. The fallback and the surface assertion cover different cases.
- `preview-1440` shows the intended composition but not a strong one. Content is 56rem wide because `globals.css` sets `main { max-width: 66rem; padding: up to 5rem }`, so the catalog column is about 26rem and a single product fills half of a two-column grid. The same stylesheet's `header { border-bottom; margin-bottom: 3rem }` draws a rule under the shop's name, and `p { max-width: 52ch }` most likely makes the notice's second paragraph wrap narrower than its first line. Both are global rules outside the P1-H paths. Within the reserved files, a later change could clear the hero's border and margin, and set the notice paragraph's width.
- `revoked-preview-1280` shows the access-lost heading in one line at a readable size. The notice text is indented more than the heading's box suggests because the shell's padding applies to the heading itself, not to a wrapper.
- Browser coverage is still Chromium only, synthetic data and disposable infrastructure. Hosted CI does not run these phases.
- The run 6 request that returned a 200 without the title is investigated in Opus's H-2 stage and record, not here.

## Rollback

Delete `product-guide.tsx`, its CSS and test, the empty-preview guidance, the new spec, this record and the captures, and restore the three legacy specs and the panel test. Astra's page integration imports `ProductGuide`, so revert her integration first.
