# C3 · Platform offer and quote request

Version 1 · contract · 23 December 2026 · design base `ae4bf89dab138183573bc23ad6dc4f9d578c1d30` · author Opus (acting lead)

A Philippine merchant who is evaluating Merqloom should come away with three things: what assisted setup includes, what happens after they ask, and how to request a quote through one staffed action. An operator must see and answer every request without a database edit. This draft covers the Platform page and the quote request only. The retail compositions listed under C3 in the [pilot plan](../roadmap/COMMERCIAL_PILOT.md) depend on O4 product, delivery and returns data. They get a separate C3b contract.

The [pilot plan](../roadmap/COMMERCIAL_PILOT.md), [ADR-008](../decisions/ADR-008-commercial-pilot.md), [claims register](../conversion/CLAIMS_REGISTER.md), [merchant activation](../architecture/MERCHANT_ACTIVATION.md) and [merchant Google access](MERCHANT-GOOGLE.md) remain in force. The [examples](C3-PLATFORM.json) are synthetic.

## Amendment 1 · contract review · 23 December 2026

These changes come from Sonnet's contract review. Opus accepted them as acting lead. Where they conflict with the rest of this contract, this amendment governs.

**Submit action and field errors (B1)**
- The submit action is `(previous: QuoteFeedback, formData: FormData) => Promise<QuoteFeedback>`, used through `useActionState`. This is the `presentation-form.tsx` pattern and it works without JavaScript.
- For 400, 413 and 429 the action returns feedback that carries the typed input. Nothing goes to Redis.
- It redirects to a fresh status page in these cases:
  - success;
  - 409 `ALREADY_OPEN`, `REQUEST_REUSED`, `CLOSED` or `REVISION_CONFLICT` (reload the truth);
  - an uncertain outcome, with the opaque handle.
- Redis holds only the uncertain case.
- Withdraw stays `(formData: FormData) => Promise<void>`. An uncertain withdraw reloads the status and needs no Redis state.

**Whether a new request is allowed (B2)**
- GET `none` and `closed` include `canRequest: boolean` and `nextAt`.
- `nextAt` is an ISO UTC time when `canRequest` is false, and null otherwise.
- The 429 response stays for races.

**Text fields (N3)**
- `productSummary` and `note` allow line feeds. CRLF is normalised to LF.
- All other text fields are single-line.
- Lengths are counted in Unicode code points.

**Copy (B6)**

| State | Wording |
| --- | --- |
| Rate-limited | "You've reached the limit of three requests in 24 hours." When `nextAt` is present, add "You can send another after <date and time in Asia/Manila>." |
| Closed, `quoted` | "We replied with a quote." No channel is named and the quote itself never appears in the app. |
| Closed, `declined` | "We couldn't take this request on." |
| Closed, `withdrawn` | "You withdrew this request." |
| Closed, `no-response` | The merchant did not answer the operator's contact: "We closed this request because we didn't hear back from you." |

**More interface states (N1, N2)**
- **Withdraw** has a native `<details>` confirmation stating that closing is final and that a later request counts toward the limit.
- **Withdraw conflict:** `CLOSED` and `REVISION_CONFLICT` reload the status with the notice "Your request changed before we could withdraw it. Check the status below."
- **Revoked (403):** shows "Shop access is unavailable."
- **Withdraw of an unknown request, or one that belongs to another applicant:** 404 `NOT_FOUND`. The page reloads the status.
- **Expired:** reuses the existing expired panel.
- **Never displayed:** request IDs and revisions.

**Interface between the lanes (B5)**
- `M/onboarding/quote/view.ts` (Sonnet) holds:
  - the `QuoteView` union (`none | open | contacted | closed` with `contactEmail`, `canRequest`, `nextAt` and the summary);
  - `QuoteFeedback`;
  - `QuoteNotice` (`conflict`, `uncertain`, `expired`, `unavailable`, `withdraw-conflict`);
  - enum labels, field rules and messages, Asia/Manila date formatting, and all visible quote copy.
- `quote-status.tsx` also exports `QuoteCard({view})` for `/onboarding`.
- The submit and withdraw actions are props.
- C3-I pages write no visible copy.

**Platform page (B4, B7, N6, N10)**
- `studio-menu.tsx` and `studio.module.css` become orphaned once the new page uses `components/platform-menu.tsx`. They are removed in a later cleanup with its own reservation.
- The composition gains one captioned figure of the demo store, "Demo store with fictional products", using existing `/catalog/*.webp` images beside "Explore the store".
- The scenario cards, the concept photo and the order-study hero copy are removed.
- "One primary action" means one label and one destination. It may repeat in the hero and the closing section.
- After offer approval, the signed-out action reads "Request a quote" with the line "You'll create a merchant account first."
- Signed-in visitors keep today's "Resume shop setup" until approval.
- The D6 palette applies to `/` only. `/onboarding/quote` uses the merchant tokens.

**Reservation changes (B3)**
- Sonnet C3-U adds:
  - `apps/storefront/src/app/help/chapters.ts`, to remove the links to `/#example-order` and the sample receipt and to reword those chapters;
  - `scripts/public-copy.test.mjs`, rewritten for the new page, with the live destination check here or in `platform-browser.js` (one file);
  - `M/onboarding/quote/view.ts`;
  - `APP/components/platform-menu.tsx`.
- `scripts/browser-smoke.js` and `scripts/ux002-mobile-review.js` are legacy hand-run scripts with no CI reference. They are recorded as superseded in `C3-PLATFORM-BROWSER.md` and deleted in the later cleanup.
- `APP/layout.tsx` still describes the old order story. It stays unreserved and is noted for the cleanup.

**Claims (N12)**
- A panel test renders `/` with the offer `null` and with the synthetic offer, plus every quote state.
- It requires every rendered sentence to match a C3 claims entry, and every entry to be rendered.

**Runner (N7, N11)**
- The runner seeds the demo catalog so `/store` and `/help/*` answer 200.
- Opus publishes the phase and helper interface before Sonnet writes the browser spec. It provides:
  - operator transitions between loads;
  - a lost response after commit;
  - expiry and revoke;
  - the fourth request;
  - proof off and on.
- The runner asserts the uncertain-state TTL is at most 300 seconds instead of waiting it out.

## Release boundary

Xyrel approved this contract and decisions D1, D5 and D6 on 23 December 2026. Implementation starts only with a dated START recorded after this contract merges. Sonnet's contract review is recorded first, and Astra reviews the contract on return. Corrections from either review land as amendments.

**Not authorized:**
- email, SMS, chat or notification providers;
- analytics or tracking;
- paid services;
- deployment;
- real prices, offers or policies;
- external data transfer;
- new Admin or operator access rights.

**The public page changes in two stages:**
1. Under C3 v1, illustrative content is removed and claims are corrected (D5).
2. The quote action becomes public only after Xyrel approves the offer content (D2) and staffing (D3).

Until then the quote request exists only behind the proof flag.

## Owner decisions

**Decided 23 December 2026:** Xyrel accepted the recommendations for D1, D5 and D6. D2, D3, D4 and D7 stay open and are required before anything goes public.

Xyrel decides these. Each item lists a recommendation. Engineering can start on the recommended defaults once released, but nothing marked *before public* goes live without the answer.

| ID | Decision | Recommendation | Needed |
| --- | --- | --- | --- |
| D1 | Who can request a quote | **Signed-in merchant applicants only** (password or Google). A request then belongs to a verified account, needs no anonymous contact form, CAPTCHA or spam handling, and reuses existing sessions. Signed-out visitors create an account first, through `/sign-in?mode=create`. | **Decided 23 Dec** |
| D2 | Offer content (O1): first merchant profile, what assisted setup includes and excludes, how quotes are priced, recurring costs, refund authority | Until approved, the page shows no prices and no inclusions beyond verified capabilities. The proof uses a synthetic offer labelled "Example terms for testing only". | Before public |
| D3 | Staffing: who answers requests, how often they check, the reply window stated to merchants, and the reply channel | The operator checks the request list on a stated schedule and replies from an address Xyrel names. Merqloom sends nothing automatically (O3 is undecided). The window shown to the merchant comes from the approved offer, never from code. | Before public |
| D4 | Retention of request details | Keep requests until closed plus a period Xyrel sets. The proof keeps disposable data only. A retention job is out of scope for v1. | Before public |
| D5 | Remove the "Illustrative composite" quotes, the PHP recorded-order study and the sample fulfillment sheet from the Platform page | **Yes, in C3 v1.** The [claims register](../conversion/CLAIMS_REGISTER.md) retires illustrative endorsements and sample receipts as commercial proof, and ADR-008 makes USD the commercial default. The historical PHP evidence stays in the repository. | **Decided 23 Dec** |
| D6 | Platform visual direction | **Deep teal and pale citron**, per the [1 December direction](../design/merchant-pilot/PRODUCT_DIRECTION.md#creative-and-interaction-direction). Store and Console keep their own palettes. | **Decided 23 Dec** |
| D7 | Password accounts have unverified email addresses | Accept both kinds of account. The status page shows the address the operator will use. The operator confirms identity on first contact and never sends account or store details before that. Google accounts carry a verified address. | Before public |

## Merchant journey

1. The Platform page at `/` has one primary action.
   - Before D2 and D3 are approved, it is "Start your shop", as today.
   - After approval, "Request a quote". Signed out, it opens `/sign-in?mode=create`. Signed in, it opens `/onboarding/quote`.
2. `/onboarding` gains a "Quote" card for every signed-in applicant, waiting or assigned. It shows the current request state and one link to `/onboarding/quote`.
3. `/onboarding/quote` shows the form when there is no open request, and the status otherwise.
   - The form asks only for what an operator needs to prepare a quote.
   - It states the contact address and what happens next.
4. After submission the merchant sees "Request received". When an operator records contact, the status shows "We contacted you" with the date. When closed, it shows the outcome, and a new request can be made.
5. While a request is open or contacted, the merchant can withdraw it. A withdrawal is final for that request.

A quote does not assign a store, publish anything, take payment or create a commitment. The status page says so in plain words.

## Request fields

All text follows the [presentation text rules](C2-PRESENTATION.md): NFC, no control characters, no HTML or URLs as destinations, trimmed, length limits in characters. A request carries no free-form contact data. The contact address is the applicant's account email, read on the server.

| Field | Type | Rule |
| --- | --- | --- |
| businessName | text | Required, 2–80 characters |
| productSummary | text | Required, 10–280 characters: what they sell |
| catalogSize | enum | `1-10`, `11-50`, `51-200`, `over-200` |
| stockSource | enum | `held`, `supplier`, `both`, `unsure` |
| launchWindow | enum | `within-1-month`, `1-3-months`, `later`, `unsure` |
| note | text | Optional, at most 1,000 characters |
| consent | literal `true` | "Merqloom may contact me at this address about this request." |
| requestKey | UUID v4 | Issued by the server with the form. Stable for one reviewed submission. |

## Backend

### Gate

- **Flag:** `MERQLOOM_C3_QUOTE_PROOF=yes` on backend and storefront.
- **Disposable database check:** the proof requires `merqloom.c3_quote=enabled` from `pg_db_role_setting` for the connected database, setrole 0, read the same way as the C2 markers.
- **Off or invalid:**
  - quote routes answer an empty 404, including HEAD;
  - no quote migration runs and the default installation gets no table;
  - turning the proof off keeps the records.
- **Release:** enabling outside disposable proof needs a separate release after D2–D4.

### Model

The `merchant-quote` module owns `merchant_quote_request`:

| Column | Notes |
| --- | --- |
| id | Server-generated, `mqr_` prefix |
| applicant_id | Foreign key to the merchant applicant |
| request_key | Unique |
| body_digest | SHA-256 of the canonical validated body |
| status | `open`, `contacted` or `closed` |
| close_reason | `quoted`, `declined`, `withdrawn` or `no-response` |
| the six fields | As listed under Request fields |
| revision | Integer |
| created_at, contacted_at, closed_at, updated_at | Timestamps |

- **One active request:** a partial unique index on `applicant_id WHERE status IN ('open','contacted')` enforces one active request per applicant under concurrency.
- **Rate limit:** at most three new requests per applicant in any rolling 24 hours, counting withdrawn ones, checked inside the insert transaction.

### Applicant API

Uses the existing `merchant_applicant` bearer authentication and session. Never accepts an applicant, request ID or email from the body. Responses are private, no-store and noindex. Body limit 8 KiB. Unknown keys and duplicate form fields are rejected.

| Endpoint | Contract |
| --- | --- |
| `GET /merchant/applicant/quote-request` | 200 with exactly one of four states.<br>• `none`: includes a fresh `requestKey`.<br>• `open` and `contacted`: include the request summary and revision.<br>• `closed`: includes the last request summary and a fresh `requestKey`.<br>Always includes `contactEmail`.<br>Revoked applicants get 403. GET never writes. |
| `POST /merchant/applicant/quote-request` | Creates a request. See the rules below. |
| `POST /merchant/applicant/quote-request/withdraw` | `{id, revision}`. Closes with `withdrawn`. A stale revision returns 409 `REVISION_CONFLICT`. Already closed returns 409 `CLOSED`. |

**POST rules:**
- Validates every field, with field-level 400 codes.
- Looks up `requestKey` before any other check. The same key with the same digest returns the original result, even if the request has since changed. The same key with a different digest returns 409 `REQUEST_REUSED`.
- A new key while a request is active returns 409 `ALREADY_OPEN`.
- Over the rate limit returns 429 `TOO_MANY`.
- Success returns 200 `{id, status:'open'}` only. The page reloads state separately.

Error codes are listed in the examples. Diagnostics never include request text, email, tokens or keys.

### Operator command

Same pattern as [activation](../architecture/MERCHANT_ACTIVATION.md). There is no web route and no new access right.

```sh
MERQLOOM_QUOTE_ACTION=list \
pnpm exec medusa exec ./src/scripts/merchant-quote.ts
```

| Action | Inputs | Effect |
| --- | --- | --- |
| `list` | None | Active requests, oldest first. Shows id, age, status, business name, catalog size, stock source and launch window. |
| `show` | `MERQLOOM_QUOTE_ID` | The full request and the applicant's account email. |
| `contacted` | `MERQLOOM_QUOTE_ID`, `MERQLOOM_QUOTE_REVISION` | `open` becomes `contacted` and `contacted_at` is set. |
| `close` | `MERQLOOM_QUOTE_ID`, `MERQLOOM_QUOTE_REVISION`, `MERQLOOM_QUOTE_REASON` (`quoted`, `declined` or `no-response`) | Closes the request. |

- Exact revisions are required.
- Repeating the exact same transition is safe.
- A stale or invalid transition fails without writing.
- The command prints no tokens.
- Operator replies happen outside Merqloom through the D3 channel.

## Storefront

- **Proxy:** `/onboarding/quote` follows the existing applicant session and private header rules. Signed out, it redirects to `/sign-in`.
- **Server actions:**
  - Submit and withdraw use `(formData: FormData) => Promise<void>` and redirect to a fresh status page on success.
  - On an uncertain outcome (timeout, 503, malformed reply), the action keeps the reviewed submission and its `requestKey` in short-lived Redis state. That state is scoped to the applicant session and to one random, non-authorizing handle in the redirect, and it expires within five minutes. Retry resends the same key. This is the C2-PUB pattern.
  - Definitive errors (409, 429, 400) clear that state and show the matching message.
- **No JavaScript:** the whole journey works without JavaScript.
- **Public page:**
  - Reads no quote data.
  - Holds no merchant data, cookies or client storage beyond the existing session.
  - The quote action appears only when the proof is on or an approved offer exists.

### Offer content

The offer lives in one reviewed module, `apps/storefront/src/app/offer.ts`. It exports `approvedOffer: Offer | null`.
- Production keeps `null` until Xyrel approves D2 and D3 in a PR. With `null`, the page shows no prices, inclusions or reply window.
- The proof injects the synthetic offer from the examples. It is labelled "Example terms for testing only" wherever it renders.

## Platform page (`/`)

Composition, in order:
1. **Hero:** one primary action and the "Explore the store" link.
2. **What assisted setup includes:** verified capabilities only, plus the offer when approved.
3. **How it works:** three steps.
   - "Request a quote" (or "Create your account" before approval).
   - "We review your shop with you".
   - "An operator assigns your store and you finish setup".
4. **What is not available yet:** live payments, supplier ordering and delivery tracking, stated plainly.
5. **FAQ.**
6. **Closing invitation.**
7. **Footer:** only destinations that resolve.

Use the D6 palette with its own CSS module. Keep the shared appearance control, keyboard and focus behaviour, and the existing Help and Store links.

**Removals (D5):**
- `ShopPerspectives` and its "Illustrative composite" quotes;
- the PHP recorded-order study and its receipt and fulfillment image links;
- the sample fulfillment sheet.

The historical evidence files stay in `public/studio/` and the verification records. No page links to them.

## Claims

Every visible sentence on `/` and `/onboarding/quote` gets a C3 entry in the [claims register](../conversion/CLAIMS_REGISTER.md), recording:
- the exact text;
- the evidence (route, test and commit);
- the audience and limits;
- review by the lead.

**Rules:**
- No testimonials, client names, counts, ratings or urgency.
- No "instant" provisioning.
- No price, reply window or inclusion that is not in `approvedOffer`.
- No PHP amounts on the Platform page.
- No mention of features that are not working (payments, supplier dispatch, tracking), except in the "not available yet" section.

**Live destination check:** a test fetches every link and form action on `/` from the built storefront and requires 200 (or the documented redirect for `/sign-in` and `/onboarding`). It fails on `mailto:`, `tel:` or any external link that is not on an approved list, which is empty by default.

## Interface states (`/onboarding/quote`)

| State | Content |
| --- | --- |
| none | The form, the contact address, what happens next, the non-commitment sentence. |
| submitting | The pending button keeps its size and is disabled until the reply arrives. |
| open | "Request received", submitted date in Asia/Manila, summary, Withdraw. |
| contacted | "We contacted you" with the date, summary, Withdraw. |
| closed | The outcome in plain words, and a new form if the rate limit allows. |
| rate-limited | "You can send another request tomorrow." No form. |
| conflict | Already open or reused: reload state and show it. |
| uncertain | "We couldn't confirm your request." Retry with the same submission. |
| service error | Retry and sign-out, with no stale data. |
| expired | Sign in again. |

**Field errors:** inline, with a linked summary, and input preserved.

**Checks:**
- Widths 320, 390, 768, 1280 and 1440.
- Light, dark and system themes; keyboard; visible focus; contrast.
- Reduced motion; 200% text; no JavaScript.

## Reservations for the implementation START

APP means `apps/storefront/src/app`. M means `APP/(merchant)`. B means `apps/backend/src`. Each writer uses a fresh worktree from the accepted contract merge.

| Writer | Branch | Exact scope |
| --- | --- | --- |
| Opus C3-S | feat/c3-quote-api | `apps/backend/medusa-config.ts`<br>`B/api/middlewares.ts`<br>`B/api/merchant/applicant/quote-request/route.ts`<br>`B/api/merchant/applicant/quote-request/withdraw/route.ts`<br>`B/modules/merchant-quote/{index.ts,quote.ts,migrations/Migration20261224000100.ts}`<br>`B/scripts/merchant-quote.ts`<br>`scripts/{merchant-quote-api.test.mjs,c3-runner.mjs}`<br>`docs/verification/C3-QUOTE-API.md` |
| Sonnet C3-U | feat/c3-platform-ui | `APP/page.tsx`<br>`APP/platform.module.css` (new)<br>`APP/components/shop-perspectives.tsx` (delete)<br>`M/onboarding/quote/{quote-form.tsx,quote-status.tsx,quote.module.css}`<br>`scripts/{platform-browser.js,merchant-quote-panel.test.mjs}`<br>`docs/conversion/CLAIMS_REGISTER.md` (C3 section only)<br>`docs/verification/C3-PLATFORM-BROWSER.md` |
| C3-I, integration | feat/c3-quote-integration | `apps/storefront/src/proxy.ts`<br>`M/actions.ts`<br>`M/session.ts`<br>`M/onboarding/page.tsx`<br>`M/onboarding/quote/page.tsx`<br>`APP/offer.ts` (new)<br>`scripts/merchant-quote-read.test.mjs` |

**Rules:**
- C3-I belongs to Astra. If Astra is still unavailable at START, Opus takes it as acting lead. Sonnet then reviews every Opus head, and Xyrel approves each merge. No self-approval.
- `studio.module.css` and `components/studio-menu.tsx` stay untouched and become orphaned (Amendment 1). They are removed in a later cleanup with its own reservation.
- Opus owns the combined runner and its single heavy lock.
- Fresh disposable network, storage and synthetic identities only. No published ports.
- Keep PRs open, and merge only with Xyrel's individual approval.

## Acceptance matrix

**API (disposable):**
- Every example, plus rejection of:
  - unknown keys and duplicate fields;
  - invalid UTF-8 and over-length text;
  - each bad enum value;
  - a missing or false consent;
  - an oversized body.
- Gate off, a spoofed marker, migration and restart.
- Revoked, waiting and assigned applicants. Same-email password and Google applicants stay separate.
- Two concurrent first submissions give exactly one active request. A replay after the request has closed returns the original result.
- `REQUEST_REUSED`, `ALREADY_OPEN`, `TOO_MANY` on the fourth request in 24 hours, `REVISION_CONFLICT` on withdraw, and a withdraw racing an operator `contacted`.
- Every operator action, including stale and repeated ones.
- No native commerce, activation or presentation data changes.
- No request text, email or key appears in the logs.

**Browser (disposable):**
- Every state in the table above.
- Submit with a lost response, then a retry that converges.
- Two tabs.
- Sign-out and expiry, and Back after sign-out.
- An operator transition between page loads.
- The public page with the proof off and on: no "Illustrative composite", no `PHP`, one primary action, and the live destination check.
- All widths and modes from the checks list.

**Regression:** merchant Google 12 phases, onboarding 8, presentation 16, products 23 and publication 15, with the quote proof off and then on.

## Rollback

1. Turn the proof flag off. Quote routes return 404 and records are kept.
2. Revert the integration, then the interface, then the producer.
3. The public page changes under D5 revert with the interface PR.

No data migration rollback is needed in a disposable proof.
