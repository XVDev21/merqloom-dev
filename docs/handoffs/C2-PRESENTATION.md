# C2-P · Private storefront presentation

**Proposal for review, 21 December 2026.** Start from `3c4cb04fe4e27704f52e41b29015dec7efab5aae`. The [readiness contract](C2-SETUP.md) and the [pilot gates](../roadmap/COMMERCIAL_PILOT.md) remain in force. No runtime, migration or publication release is implied.

## Merchant outcome

An assigned merchant can see how their own shop would look to a Philippine buyer before any public change. Start in the workspace, edit a short introduction, choose an accessible visual preset, inspect a private rendering at phone and desktop sizes, then return to the editor without losing the draft. Keep the native store label, existing private shop name and presentation content distinct.

Use the merchant’s existing name instead of adding a second name field. Show the merchant what changed and whether the preview reflects saved or unsaved work. Keep preview controls outside the retail composition. A visible private-preview notice and a return action must remain available. No public URL, share token, publish action or checkout.

## Decisions before implementation

| Decision | Proposed default | Alternative |
| --- | --- | --- |
| Preview audience | Current signed-in applicant with a live assignment | Separately authorized operator review after an explicit access decision |
| Persistence | Private versioned drafts with expected-revision checks on disposable data | Temporary preview with no revision writes or persistence claims |
| Policy ownership | Merchant drafts, Xyrel approves before publication | Xyrel supplies and approves all copy |

Until decided, do not expose a preview, grant access or create a schema. Unapproved policy content stays absent and unverified. Record decisions in the [register](../governance/DECISION_REGISTER.md). Public release needs separate approval even after these choices.

## Constraints and tests

- Resolve the actor, assignment, store and channel on the server for every read and any authorized save. Recheck access before returning the result. Never treat a channel key, email or route parameter as authorization. Applicant B, revoked access, sign-out, expiry and a shared-device revisit must reveal no earlier content.
- Keep responses private, uncached and out of indexes, including errors. Test direct navigation and browser Back. Fail closed when disabled. Use only the verified commercial disposable environment. Never change retained configuration.
- Use plain text and allowlisted presentation choices. Reject unsupported fields. Avoid arbitrary HTML, CSS, scripts or remote assets. Keep brand controls accessible in light, dark and system themes.
- Use current Medusa data only. Scope to visible eligible direct variants in the bound channel with actual PH USD pricing. Never convert PHP, snapshot prices into a draft, modify native publication or imply delivery eligibility. Distinguish an empty collection from a failed read. Test price and stock changes across reloads.
- Prove the public storefront, selected variant and cart are unchanged in a second browser. Compare native record counts before and after preview. No checkout, payment, order or inventory writes.
- For persistent drafts, demonstrate save, retry after a lost response, restart, two-browser stale edits and explicit conflict recovery without overwriting local input. A name revision and presentation revision are independent. For temporary preview, explain exactly when edits expire.
- Verify keyboard, no-JS, reduced motion, 200% text and 320/390/768/1280/1440 px layouts. Inspect rendered captures and remove private fields from evidence.

## Delivery sequence

1. Opus maps storage, authorization and native reads. Sonnet maps editing and preview states against the existing interfaces. Each reviews the other’s proposal.
2. Astra reconciles owner decisions and publishes a versioned contract, fixtures, exact writer paths and rollback before runtime work.
3. After contract acceptance, verify the producer and consumer separately. Astra integrates the protected route. Require combined evidence with exact inputs and independent review before acceptance.

Withhold this proposal or revert the documentation change to roll back. A future runtime rollback must disable access without deleting drafts or rewinding commerce data.
