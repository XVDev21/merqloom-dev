# Merchant readiness · SetupView v1

Xyrel approved readiness work on 20 December 2026 after the [C1 gate](../governance/ACTIVE_WORK.md) is reconciled. This contract targets one assisted PH merchant on the isolated commercial USD profile. It does not authorize deployment, buyer binding activation, publication or commerce. [Commercial plan](../roadmap/COMMERCIAL_PILOT.md) · [Owner decisions](../governance/DECISION_REGISTER.md) · [Synthetic examples](C2-SETUP.json).

## Release sequence

1. Astra records the merged C1 evidence and disposition of remaining gates. The common base for verification is bf852c3, including [account-mode USD](../verification/C1-ACCOUNT-USD.md) and [browser evidence](../verification/C1-ACCOUNT-USD-BROWSER.md). Direct USD in account mode is disposable only. Earlier simulation-only descriptions are historical.
2. Independent review of this contract and fixtures precedes implementation. Wait for Astra to publish the accepted base and path reservations. Opus owns the native read model and route. Sonnet owns the isolated checklist and browser tests. Astra owns the authenticated Next integration. Cross-review and test the combined tree before integration acceptance.
3. Keep disconnected carts private and unresolved transfers report-only in disposable databases. Never use setup to grant ownership, recover a receipt or edit a cart. Production identity, operator tooling, locks and recovery, live populated-cart evidence, delivery terms, policies, pricing approval and release remain separate gates.

## Private read model

Proposed GET /merchant/applicant/setup. The v1 proof runs only in a verified disposable commercial environment. Existing demo and retained behavior must stay unchanged. Require a separate release for wider use. Reuse applicant bearer authentication, verifiedApplicant and the live assignment checks in merchant-applicant/activation.ts. Resolve applicant, store, owner and default sales channel server-side. Accept no caller-supplied scope. The assigned applicant may read scoped aggregate setup information only. No customer, native Admin or supplier privileges. Use private, no-store on every response including errors. HEAD requires the same authorization and returns no body. No mutation, redirects, public indexing or cache reuse.

- Missing or wrong credentials return 401 with code APPLICANT_UNAUTHORIZED. Never send a provider response to the browser.
- Valid applicant without assignment receives 200 waiting. Revoked or invalid assignment receives 200 unavailable. Only version and status in either response.
- Service failure returns 503 with code SETUP_UNAVAILABLE. Recheck the exact assignment and draft revision after commercial reads. Discard results on access loss or revision change. For a changed revision return 503 and let the merchant refresh. Test revocation during a read.
- Assigned 200 has exactly the keys illustrated in the fixtures. version is integer 1. revision is the existing nonnegative private name revision. The status field discriminates assigned, waiting and unavailable. The latter two contain only version 1 and status. Store name and draft name stay in the activation response. Never combine responses with different revisions. publishedRevision is null, visibility is unknown and canPublish is false. No publication model exists. A product already visible in a native channel is not evidence of a published presentation.
- counts are nonnegative integer counts for the bound channel only. drafts and published count distinct products. eligibleVariants counts distinct published variants satisfying the same price and stock checks below, before shipping. No native identifiers, email, customer data, prices, exact quantities, exception messages or URLs. Use bounded native queries. If a limit or dependency prevents reliable counts, return 503 rather than partial success.

## Ordered checks

Every assigned response contains each step once in this order. Each has id, state and reason. State is done, blocked, unknown or unavailable. Done requires a null reason. Each other state requires one code from its row. A downstream prerequisite code describes why the next check could not run. Use the first failed prerequisite in table order. For mixed variants retain the candidates that pass each successive predicate, reporting the first predicate that eliminates the last candidate. Never combine one variant's price with another's inventory.

| id | Rule | Reasons in check order |
| --- | --- | --- |
| identity | A private shop name is saved. | NAME_REQUIRED |
| region | Exactly one PH region with native USD and USD store default. | REGION_NOT_PH_USD |
| product | At least one nondeleted draft or published product in the assigned channel. Draft creation counts as progress. | PRODUCT_REQUIRED |
| price | Require valid region and product, then a published variant with an explicit valid Medusa calculated USD price in this region and channel. No FX, PHP fallback or relabeling. | REGION_NOT_PH_USD, PRODUCT_REQUIRED, DRAFT_ONLY, PRICE_MISSING_USD |
| stock | Start with price-qualified variants. Require direct product source, managed inventory, no backorder, linked location and enough available stock for one unit including component requirements. | PRICE_REQUIRED, SOURCE_NOT_DIRECT, STOCK_UNMANAGED, STOCK_BACKORDER, STOCK_NO_LOCATION, STOCK_NONE |
| shipping | Require a stock-qualified variant and a compatible native shipping profile with a channel-linked stocked location serving PH and a USD option applicable to that variant. No inferred nationwide coverage or invented rate. | STOCK_REQUIRED, SHIPPING_NONE_PH, SHIPPING_PRICE_NOT_USD, SHIPPING_UNVERIFIED |
| policy | Unknown until a policy source and approved copy exist. | POLICY_UNVERIFIED |
| preview | Unavailable in v1. | PREVIEW_UNAVAILABLE |
| publish | Unavailable in v1. | PUBLISH_UNAVAILABLE |

Use unknown for SHIPPING_UNVERIFIED and POLICY_UNVERIFIED. Other failed checks are blocked except preview and publish. Missing products or region do not erase a saved name. Product creation may proceed independently of region. DRAFT_ONLY includes no published variants. Never instruct a merchant to publish just to pass a check. If the default channel cannot be verified, return 503 SETUP_UNAVAILABLE without counts. A configuration failure must never be presented as loss of assignment.

## Combining the two reads

1. Do not load setup for a visitor whose activation is not assigned. Keep the existing sign-in, expired, waiting and unavailable paths. Never show previously loaded details after session expiry.
2. The only error bodies are HTTP 401 `{"code":"APPLICANT_UNAUTHORIZED"}` and HTTP 503 `{"code":"SETUP_UNAVAILABLE"}`. Neither includes version. Map 401 to expired sign-in. A 503, wrong version, extra or missing keys, inconsistent step order or malformed value means retry without a checklist. Do not interpret a transport failure as revocation.
3. When activation was assigned but setup is waiting or unavailable, the restrictive state wins. Suppress the prior name, counts and Admin links. On revision mismatch offer a fresh read of both sources, with no checklist. Do not overwrite unsaved name edits on a retry. Only the authenticated activation form handles save conflicts.
4. The JSON examples are named bodies. unauthorized and serviceFailure exercise 401 and 503 respectively. All other examples use 200.

## Checklist and recovery

Keep the native assigned store, private draft and draft revision distinct. Leave the current waiting, expired, edit, conflict and sign-out flows intact. Show the first unfinished actionable check prominently, with plain-language guidance and a way to inspect other checks. Explain what requires operator assistance. Do not display internal reason codes. For example, if the USD variant has no stock, say “Add stock for the variant you priced in USD.” The shop name draft is saved privately. Native product publication may expose products to buyers.

Select the earliest actionable step in checklist order. Keep every unresolved step visible, including prerequisites. Use this ownership map.

| Reasons | Who acts and what to show |
| --- | --- |
| NAME_REQUIRED | Merchant edits the private name using the existing form. |
| PRODUCT_REQUIRED, PRICE_MISSING_USD | Merchant opens Products to create a draft or review the variant’s USD price. |
| SOURCE_NOT_DIRECT | Merchant verifies the stock source in Products. Explain that direct inventory requires confirmed merchant stock. Ask the operator to confirm the metadata when unsure. Never advise relabeling supplier inventory or construct a product-specific URL. |
| STOCK_UNMANAGED, STOCK_BACKORDER | Merchant reviews inventory tracking and backorder settings on the variant in Products. |
| STOCK_NONE | Merchant checks available stock in Inventory. |
| REGION_NOT_PH_USD, STOCK_NO_LOCATION, SHIPPING_NONE_PH, SHIPPING_PRICE_NOT_USD | Operator checks the PH region, channel links or delivery setup. Give the merchant a description of what to request. No unapproved support address or operator controls. |
| DRAFT_ONLY | Informational. “Your draft is saved. We check prices on published variants. Publishing can make a product visible to buyers.” No publish action. |
| PRICE_REQUIRED, STOCK_REQUIRED | Point back to the prerequisite. Do not add a second task. |
| SHIPPING_UNVERIFIED, POLICY_UNVERIFIED, PREVIEW_UNAVAILABLE, PUBLISH_UNAVAILABLE | Explain what cannot yet be verified or performed. No action button. |

If no merchant action remains, summarize the first operator dependency or show “No shop tasks for you right now. Publication is unavailable.” Never label this state ready to sell. Refresh remains available.

Use the existing validated Admin origin and separately authenticated destinations only. Candidate paths are /app/products, /app/inventory and /app/settings/locations. Verify each destination before linking. No credential transfer, guessed links, fake controls or publication buttons. On transient failure show a retry with no stale results. On unknown or malformed responses fail closed. Preserve local edits during revision conflicts. The existing activation write is the only name-save path.

## Required evidence

- Empty commercial install, saved draft, published direct variant, split price and stock, PHP-only, missing source, unmanaged inventory, backorders, reservations, deleted and foreign records, mismatched shipping profiles and inaccessible locations. Include unavailable shipping evidence. Verify deterministic output and unchanged data.
- Wrong role, applicant B, expired session, owner removal and revocation before and during reads. Assert the exact allowlist, no-store and no stale cross-user response.
- Server-rendered checklist, keyboard, no JavaScript, 200% reflow, light, dark, system and reduced motion across 320, 390, 768, 1280 and 1440 px. Verify reload, two-browser draft conflict and independent Admin sign-in. Include redacted evidence.
- Never assert public readiness from these checks. Roll back by withholding or reverting the isolated change, leaving native commerce and drafts intact. Stop on missing access, owner terms, schema changes, scope collisions or fixture drift.
