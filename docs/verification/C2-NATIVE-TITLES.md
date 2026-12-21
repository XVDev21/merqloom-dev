# C2 native product titles · Unicode review (P1-H H-3)

21 December 2026, Opus. This is a read-only code review at main `1b3cf60`. **Nothing here was executed against a stack**: every behaviour below is read from code, with file and line. Findings and options only. Any behaviour change needs a decision by Xyrel (through Astra) and a contract line before implementation.

## Where native titles reach merchant surfaces

| Surface | Source | Title rule |
| --- | --- | --- |
| SetupView v1 (`/merchant/applicant/setup`) | `setup-view.ts` | Carries no titles: counts and reasons only |
| Presentation v1 preview catalog (`/merchant/applicant/preview`) | `previewCatalog`, `apps/backend/src/modules/merchant-presentation/presentation.ts:157–175` | `plain()` at `:148` requires a string, not blank after trim, and no `\p{Cc}` or `\p{Cf}`. A failing product title (`:165`) or shown variant title (`:168`) calls `unavailable()`, so the whole read fails. Passing titles are trimmed (`:169`, `:171`). |
| Storefront preview decoder | `title()`, `apps/storefront/src/app/(merchant)/onboarding/presentation/view.ts:32–34` | Rejects `\p{Cc}`, `\p{Cf}`, `\p{Zl}` and `\p{Zp}`. A failing title rejects the whole payload, so the preview shows its unavailable state (`:49`, `:53`). |
| Public retail PDP and catalog | `apps/storefront/src/app/store/[handle]/page.tsx` | Rendered as React text, which is escaped. There is no character rule. Retail is outside P1 merchant scope. |

The checks cover only the products that are shown: the first 24 eligible products by handle, and each product's first shown variants. Titles beyond the display caps are never checked.

## Findings

1. **One title blocks the whole preview.**
   - The producer and the decoder fail closed for the whole catalog. A single displayed product or variant title with a control or format character makes the merchant's entire preview "temporarily unavailable", with no indication of which product or why.
   - `\p{Cf}` includes characters that occur in ordinary catalog text:
     - U+200D zero-width joiner, in emoji sequences such as 👩‍🍳 and in several scripts;
     - U+200C zero-width non-joiner;
     - U+00AD soft hyphen;
     - U+200E/U+200F direction marks;
     - U+2060 word joiner;
     - U+FEFF BOM, which spreadsheets often carry.
   - `\p{Cc}` includes U+0009 tab, which is common when titles are pasted from spreadsheets.
   - Severity: availability only. Nothing leaks and nothing is written. The operator, not the merchant, can fix the title.
2. **The producer and consumer disagree on U+2028/U+2029.**
   - The producer allows `\p{Zl}` and `\p{Zp}`, but the storefront decoder rejects them.
   - The same native title therefore yields a 200 from the API and an unavailable preview in the storefront. That is the limitation recorded in the C2-P API record.
   - The visible outcome is the same as finding 1, but the failure lands in the consumer instead of being refused at the producer.
3. **The text rules have no NFC step.**
   - Presentation fields are NFC-normalized on save (`presentation.ts:65`); native titles are not normalized.
   - This has no effect on display or eligibility. Ordering compares raw code units (`:147`), so canonically equal titles may sort apart. That is cosmetic.
4. **There is no spoofing exposure in merchant surfaces.** Bidi controls (U+202A–E, U+2066–9) are all `\p{Cf}`, so they are refused rather than rendered. Retail renders them, but retail is outside this scope.

## Options (for decision; none implemented)

| Option | Change | Contract impact |
| --- | --- | --- |
| A. Keep failing closed and document it (status quo) | Operator guidance: titles must not contain tabs or invisible formatting characters | None |
| B. Align U+2028/U+2029 | The producer's `plain()` also rejects `\p{Zl}\p{Zp}`, so the refusal happens at the source with the same visible outcome | Backend only. Presentation v1 already forbids these in the consumer. Needs a contract note. |
| C. Skip per product | Leave an unsafe title out of the preview instead of failing the whole read, and report a count (for example, "1 product can't be shown") | Presentation v1 wire change (new field) and copy. Needs a decision. |
| D. Allow-list joiners | Accept ZWJ and ZWNJ (and possibly the soft hyphen) inside titles, and keep rejecting bidi and other controls | Changes the text rules on both sides. Needs a decision and a security review. |

**Recommendation:** B as a small consistency fix, with A's operator guidance now. Before any production catalog import, decide between C and D. A single emoji title failing every merchant preview is a likely support issue.

## Evidence limits

- This is a code reading only. A disposable runner case could prove findings 1 and 2 by creating a native product titled with a ZWJ emoji, and another with U+2028, then reading `/merchant/applicant/preview` and the storefront page. That case is not written, because it would assert current fail-closed behaviour that may be about to change. Add it with whichever option is chosen.
- Medusa's own Admin input rules for titles were not reviewed.
