# C2-P · Private storefront presentation

**Presentation v1 · scope approved 21 December 2026.** Contract parent `3c4cb04fe4e27704f52e41b29015dec7efab5aae`. The [readiness contract](C2-SETUP.md) and the [pilot gates](../roadmap/COMMERCIAL_PILOT.md) remain in force. Implementation starts only from the reviewed merge commit, with a separate dated assignment. Only the guarded disposable migration is approved.

## Merchant outcome

An assigned merchant can see how their own shop would look to a Philippine buyer before any public change. Start in the workspace, edit a short introduction, choose an accessible visual preset, inspect a private rendering at phone and desktop sizes, then return to the editor without losing the draft. Keep the native store label, existing private shop name and presentation content distinct.

Use the merchant’s existing name instead of adding a second name field. Preview only saved content. Label the preview “Saved details” and explain that unsaved edits are excluded. Never display revision numbers. Keep preview controls outside the retail composition. A visible private-preview notice and a return action must remain available. No public URL, share token, publish action or checkout.

## Approved scope

Xyrel approved a persistent, private, versioned draft for the signed-in merchant with a live assignment. Only that merchant can preview their saved private name. Keep revoked data inert. Expiry discards unsaved text. No operator preview, draft transfer, public name, publishing, restore or sharing. Show eligible direct variants, availability without quantities and neutral placeholders. O4 image rights and O5 policy ownership, copy and approval remain separate. No policy fields.

Ship Sage as the only enabled preset in this contract and fixtures. Ink is a follow-up after contrast qualification and a reviewed enum extension. Show the current style without a one-option selector. Do not create a historical revisions table. The current private draft has its own monotonically increasing revision.

## Merchant flow

1. On the assigned workspace, show a private presentation entry after the existing shop name is saved. Keep the name editor at `/onboarding?edit=1` with its existing activation revision. Never submit a name and presentation in one action. No eligibility requirement for seeing an empty preview.
2. At `/onboarding/presentation`, show the saved name read-only, an optional tagline (120 Unicode code points), optional introduction (600) and one enabled preset. Normalize CRLF to LF in the introduction, apply Unicode NFC and trim before counting on both sides. Apply the validation order below. Test 120 and 121 code points in both the producer and consumer. Sage reuses the current palette. Ink requires new preview-scoped tokens and the full contrast matrix before it can be offered. Show field errors beside the input. Offer Save and Save and preview. Preserve input on validation errors and conflicts while still authorized. With scripting disabled use the same server action and conflict behavior.
3. Render `/onboarding/preview` from saved state in a separate layout. Reuse scoped retail typography and cards without the public navigation, purchase forms or merchant form styles. Show “Private preview”, “Nothing has been published from this preview”, Edit presentation, Back to setup and Sign out. Preserve a safe exit on service failure. Lead with the shop name, tagline and introduction, followed by the available products. With none available explain how to add an eligible product. Do not substitute demonstration products.
4. Leave SetupView v1 unchanged. Its decoder requires the preview and publishing steps to remain unavailable. Only in a separately authorized proof, render the private preview entry from its own validated read in place of the unavailable preview guidance. Keep publication unavailable. For a transient presentation failure, revert just that row to “Private preview is not available yet.” Keep the checklist and Sign out. Explicit expiry or revoked access always suppresses private details. Test the existing eight phases under `setup-only` (setup enabled, presentation disabled), plus `both-off` and `presentation-without-setup` (no presentation calls in either).

## presentation input fixtures

The existing shop-name rules stay unchanged. For the new fields, count Unicode code points after normalization on the server and in the browser. Plain string length, HTML maxlength and a schema string maximum measure UTF-16 units. Do not use them to truncate input. Validate forbidden characters before trimming to prevent invisible characters disappearing at either edge. Normalize CRLF only for the introduction, allow LF there, and reject malformed Unicode. Preserve internal blank lines up to the field limit. Use the normalized result for equality and conflict checks.

Run this Node example as a reference for the future shared fixtures. A null result means invalid input. Both optional fields permit an empty string.

```js
import assert from 'node:assert/strict'

function presentationText(field, raw) {
  if (typeof raw !== 'string' || !raw.isWellFormed()) return null
  const intro = field === 'introduction'
  if (!intro && field !== 'tagline') return null
  const value = (intro ? raw.replaceAll('\r\n', '\n') : raw).normalize('NFC')
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(intro ? value.replaceAll('\n', '') : value)) return null
  const text = value.trim()
  return [...text].length <= (intro ? 600 : 120) ? text : null
}

for (const [field, limit] of [['tagline', 120], ['introduction', 600]]) {
  for (const unit of ['a', '🌱', 'e\u0301']) {
    const atLimit = unit.repeat(limit)
    assert.equal(presentationText(field, ' ' + atLimit + ' '), atLimit.normalize('NFC'))
    assert.equal(presentationText(field, atLimit + unit), null)
  }
  for (const bad of ['\t', '\r', '\u202e', '\u200b', '\u2028', '\u2029', '\ud800']) {
    assert.equal(presentationText(field, bad + 'shop'), null)
  }
}
assert.equal(presentationText('introduction', 'A\r\nB'), 'A\nB')
assert.equal(presentationText('tagline', 'A\nB'), null)
```

Sage is the existing default. For the proposed Ink variant use preview-only tokens in `preview.module.css`, scoped to the retail composition. Do not restyle merchant controls or the shared palette. Proposed light/dark pairs are canvas `#f5f6fa/#141821`, surface `#ffffff/#202737`, text `#172035/#f5f6fa`, secondary `#46536d/#c3cde5`, action and focus `#243c85/#b6cbff`, with surface as action text. Require 4.5:1 for normal text and 3:1 for large text, controls and focus indicators. Test actual rendered pairs in every appearance and viewport. Keep Ink out of the enabled enum and fixtures until qualified.

## technical boundary

**Gates.** Require commercial bootstrap, `MERQLOOM_C2_SETUP_PROOF=yes` and `MERQLOOM_C2_PRESENTATION_PROOF=yes` on the respective servers. Neither flag belongs in the browser bundle. The runner alone provisions a fresh `mq_c2_setup` database with both `merqloom.c2_setup=enabled` and `merqloom.c2_presentation=enabled` as database-level settings. Verify the connected name and both settings in `pg_db_role_setting` at `setrole=0`. A session override cannot enable access. Require the same proof before any migration. Keep the module absent by default. Test that the default installation has neither table nor migration record, and that disabling a previously enabled proof preserves data. No automatic retained migrations.

**Draft ownership.** Scope `merchant_presentation_draft` to the exact activation binding. Serialize with revoke by locking the live activation first for share, then the draft for update. Enforce a unique binding and handle simultaneous first saves. Revision zero represents an unsaved draft. Normalize and validate before comparing. Identical current content returns the existing revision even after a lost response. A stale revision with different content returns a conflict, preserves local input and requires an explicit choice before resubmission. “Save my version” submits the revision displayed in the conflict response. If another edit lands first, return a new conflict. Never silently refresh the expected revision. Prove that two independent saves to different forms succeed without a false conflict. Keep revoked data inert, inaccessible to a new assignment. No deletion, transfer or automatic restoration.

**Read consistency.** Resolve live access before and after the scoped read. Revocation wins over a successful earlier read. Fail with a fresh-read prompt on a change of assignment, name revision or presentation revision. Exercise each change while the read is paused. Use a read-only transaction for related database reads. Do not imply a single atomic snapshot across Medusa modules. Reuse the exact [SetupView eligibility calculation](C2-SETUP.md#native-data-rules). Eligibility is evaluated before the shipping check. Preserve all 22 canonical response bodies. Require a published direct variant with no supplier mapping, valid base and calculated USD prices, managed stock, no backorders and sufficient components in one linked location. The backend supplies current USD amounts. Do not use the checkout currency fallback. Exclude draft products. Show availability only, never exact units. Use neutral placeholders until O4 image rights are approved.

**Empty and partial results.** Compute distinct `eligibleProducts`, `eligibleVariants`, the first unfinished catalog prerequisite and its allowlisted reason from the same scoped result before display limits. Inspect region, product, price and stock in that order. Return null for the step and reason when all four pass. Use those two fields for specific guidance without a second setup call. An operator dependency must not become a merchant action. Count products and variants separately. Show at most 24 products and four eligible variants per displayed product, each with shown and total counts in stable order. Test one product with five variants, 25 products and a mixture of eligible and excluded products. A failed read returns no partial catalog. At 200 products and 1,000 variants the bounded read may succeed. At 201 products or 1,001 variants require 503. DRAFT_ONLY guidance must never instruct a merchant to publish.

**Response rules.** GET and HEAD use identical authorization and status, HEAD never sends a body. Disabled routes return empty 404 before setup or presentation reads. Apply private no-store and noindex to success and failure. Reject unexpected keys at both boundaries. Allow only fixed error codes and field identifiers. No driver, provider or native error text. Use the fixtures below for expired (401), access removed, invalid fields, conflicting save (409), changed read and service failure (503). Never send native identifiers, buyer details, credentials, arbitrary links, policy fields, support details or returns text.

**Retail rendering.** Use a preview-only route group outside the merchant and public retail layouts. Format producer-supplied USD with an isolated en-PH currency formatter using the ISO code. Test parity with retail pricing without importing cart functionality. State “Buying is off in preview” in plain text. If limiting displayed rows, expose displayed and total product counts separately from variant counts. Explain any omitted variants. Use stable ordering. Do not apply fixture-specific text rewrites.

## Presentation v1 wire contract

[Shared JSON cases](C2-PRESENTATION.json) are named test data. Only the inner payloads travel over HTTP. All objects are exact, including nested keys. Reject wrong types, extra keys and malformed payloads. No query scope, identifier, redirect destination or preview token comes from the browser. Requests use the existing server-side applicant bearer. Require private no-store, noindex and nofollow on private routes, including failures. Verify the actual headers.

**C2-P v1 transport correction · 21 December 2026.** On the storefront, require `Referrer-Policy: same-origin` for /onboarding and its descendants, including disabled and error responses. The browser may send the referring URL only within the same origin. Never include private form fields in a URL. On the native presentation and preview APIs retain `Referrer-Policy: no-referrer`. Runs 6–8 isolated a regression where no-referrer on HTML caused scriptless POSTs to send a null Origin. Preserve native Next Server Action origin validation. Do not allowlist null, rewrite Origin or disable CSRF checks. Verify the existing eight C2-I phases with presentation disabled and all sixteen C2-P phases together, including scriptless name and draft saves, stale conflicts, sign-out and expiry.

Disabled GET, HEAD and POST return empty 404 before authentication. HEAD mirrors GET status and headers with no body.

| Native route | Success | Failure |
| --- | --- | --- |
| GET or HEAD /merchant/applicant/presentation | 200 with an assigned draft, waiting, name-required or unavailable | 401 or 503 |
| POST /merchant/applicant/presentation | 200 with the saved assigned draft | 400 invalid, 401 expired, 403 unavailable, 409 conflict, 413 too large or 503 |
| GET or HEAD /merchant/applicant/preview | 200 with the assigned preview, waiting, name-required or unavailable | 401 or 503 |

The only save body is the shape of `save`. Require all four fields, a safe integer expected revision from 0 to 2147483646 and a maximum 16 KiB JSON body. No client-supplied name or actor. The presentation revision starts at zero with the default empty fields and no stored row. First changed save produces revision one. An identical no-op can return zero. A future revision conflicts. Never wrap the revision. On a conflict return only the live authorized current draft. On invalid input, return one field from `tagline`, `introduction`, `preset`, `revision` or `form`. Use form for unknown keys or malformed JSON. The proxy must never forward raw provider errors.

Only the assigned applicant with a saved name receives content. GET before naming returns `nameRequired` and POST returns 403. A removed assignment wins over any earlier result. Reject read drift with 503 and no data. Presentation GET and preview each include the saved name and both independent revisions in one response. Match the activation name and revision when combining reads. Scope retries to the caller. Do not expose hidden data in HTML, streamed payloads or error details.

The preview extends the assigned draft with `catalog`. Require nonnegative integer counts, `shown` equal to returned array lengths and the smaller of total and display bound. `eligibleProducts` is the product total. `eligibleVariants` is the eligible variant total before display limits. Sort products by handle and variants by title, using native IDs only as internal tie-breakers. Require a nonempty plain-text title, available true and a finite nonnegative USD unit amount in major units per variant. Do not expose handles, IDs or SKUs. No aggregate price required. Zero eligible products implies zero eligible variants, empty products and a non-null prerequisite from the SetupView reason table. A nonempty result requires null prerequisite and reason. Delivery alone never excludes a variant. Derive the 24/25 product and 4/5 variant boundary cases from the populated example, assert stable ordering on reload and keep the separate read overflow limits.

## Constraints and tests

- Resolve the actor, assignment, store and channel on the server for every read and any authorized save. Recheck access before returning the result. Never treat a channel key, email or route parameter as authorization. Applicant B, revoked access, sign-out, expiry and a shared-device revisit must reveal no earlier content.
- Keep responses private, uncached and out of indexes, including errors. Test direct navigation and browser Back. Fail closed when disabled. Use only the verified commercial disposable environment. Never change retained configuration.
- Use plain text and allowlisted presentation choices. Reject unsupported fields. Avoid arbitrary HTML, CSS, scripts or remote assets. Keep brand controls accessible in light, dark and system themes.
- Use current Medusa data only. Match the SetupView eligible variant set in the bound channel before any display limits. Never convert PHP, snapshot prices into a draft, modify native publication or imply delivery eligibility. Distinguish an empty collection from a failed read. Test price and stock changes across reloads.
- Prove the public storefront, selected variant and cart are unchanged in a second browser. Compare native record counts before and after preview. No checkout, payment, order or inventory writes.
- For persistent drafts, demonstrate save, retry after a lost response, restart, two-browser stale edits and explicit conflict recovery without overwriting local input. A name revision and presentation revision are independent. Verify that rejected edits cannot change the stored version.
- Discard typed content on expiry. Keep the expired-save notice private and uncached. Never put typed content into the URL, logs or browser storage. Test sign-out, Back and direct revisits to each editor after expiry. The previous user's text must not reappear.
- Use commercial disposable account mode with no buyer session for the retail parity test. Compare product names, PH USD amounts and variant labels for fully eligible products. Compare a matching variant, never require identical aggregate prices when a cheaper or unpriced variant is excluded. Test both differences and unchanged buyer finish selection and cart. The preview shows variant labels on cards without a product detail route. Import no cart module into preview runtime. Keep the default PHP regression separate.
- Repeat the existing eight-phase onboarding suite with the presentation proof off. Verify private cache headers on both onboarding and preview. For each preset verify contrast, keyboard, no-JS, reduced motion, 200% text and 320/390/768/1280/1440 px layouts. Inspect rendered captures and remove private fields from evidence.

## path reservations

Astra assigns only these paths via a dated release after merge. A release must name the accepted contract SHA, exact worktrees, branches, test inputs and independent reviewers. The migration path is restricted to the marked disposable database. All paths below are relative to the stated root.

| Writer | Root | Files |
| --- | --- | --- |
| Opus | `apps/backend/` | `medusa-config.ts`, `src/api/middlewares.ts`, `src/modules/merchant-applicant/setup-view.ts` (eligibility extraction only) |
| Opus | `apps/backend/src/modules/merchant-presentation/` | `index.ts`, `presentation.ts`, `migrations/Migration20261221000100.ts` (conditional) |
| Opus | `apps/backend/src/api/merchant/applicant/` | `presentation/route.ts`, `preview/route.ts` |
| Opus | `scripts/` | `merchant-presentation.test.mjs`, `merchant-setup-integration.test.mjs`, `c2-integration-runner.mjs` |
| Sonnet | `apps/storefront/src/app/(merchant)/onboarding/presentation/` | `presentation-form.tsx`, `presentation-form.module.css` |
| Sonnet | `apps/storefront/src/app/(preview)/onboarding/preview/` | `preview-catalog.tsx`, `preview.module.css`, `preview-money.ts` |
| Sonnet | `scripts/` | `merchant-presentation-panel.test.mjs`, `merchant-presentation-browser.js` |
| Astra | `apps/storefront/src/` | `proxy.ts`, `app/(preview)/layout.tsx`, `app/(preview)/onboarding/preview/page.tsx` |
| Astra | `apps/storefront/src/app/(merchant)/` | `session.ts`, `actions.ts`, `onboarding/page.tsx`, `onboarding/setup-panel.tsx`, `onboarding/presentation/page.tsx`, `onboarding/presentation/view.ts` |
| Astra | `docs/handoffs/` | `C2-PRESENTATION.md`, `C2-PRESENTATION.json` |
| Opus | `docs/verification/` | `C2-PRESENTATION-API.md` |
| Sonnet | `docs/verification/` | `C2-PRESENTATION-BROWSER.md` |

Opus and Sonnet cross-review. Both review Astra's integration. Astra owns the contract and shared fixtures. Leave the existing name form, retail files, SetupView decoder, shared palette, CI and package manifests untouched. Reserve any added files separately before editing. Sol remains in reserve.

## Delivery sequence

1. Opus maps storage, authorization and native reads. Sonnet maps editing and preview states against the existing interfaces. Each reviews the other’s proposal.
2. Astra reconciles owner decisions and publishes a versioned contract, fixtures, exact writer paths and rollback before runtime work.
3. After contract acceptance, verify the producer and consumer separately. Astra integrates the protected route. Require combined evidence with exact inputs and independent review before acceptance.

Withhold this proposal or revert the documentation change to roll back. A future runtime rollback must disable access without deleting drafts or rewinding commerce data.
