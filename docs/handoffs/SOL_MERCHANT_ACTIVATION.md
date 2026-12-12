# Merchant activation and first workspace

Owner approved implementation after Store PR #52. Accepted product baseline is `8d0002471c3b99e91f5b638ce3657411f0916b98`. Sol owns implementation on the single shared checkout after Astra transfers it. Begin at the clean main commit containing this handoff. Open a feature branch and PR for Astra's independent acceptance. Record the actual base, head, tests and rendered evidence.

## Journey and layout

1. **Awaiting assignment** — use the existing applicant session and onboarding route. Identify the signed-in applicant, explain who assigns the shop, and provide a working refresh/resume action. Signed-out visitors return through merchant sign-in. Distinguish temporary unavailability, expired access and waiting.
2. **Set up your shop** — an explicitly assigned owner can enter, validate and save a shop name. Show the assigned store context and the next action. Preserve the draft across sign-out and a new session. A failed save retains the input and offers a retry. Distinguish unsaved edits from persisted progress.
3. **First workspace** — provide an authenticated merchant landing with the saved name, setup state, edit action and a working Manage products destination. Verify a separately authorized native Admin owner can reach their first actual product. If Admin requires another sign-in, explain this at the link. Do not exchange applicant credentials for an Admin session.

Use the approved wordmark, semantic colors, typography and shared Appearance control. Make the current task prominent. Keep desktop workspace navigation compact; on phone keep the active action immediately identifiable. Build links only for working destinations. Show pending, validation, saved, unavailable and retry states; respect keyboard, reduced motion, light/dark/System, contrast and zoom. Exclude publishing, buyer accounts, new supplier capabilities, analytics and multi-tenancy.

## Ownership and data

Use one configured merchant deployment. Extend the existing applicant lifecycle only where native functionality is insufficient. Establish a supported operator-only assignment procedure for a specific applicant ID, store ID and existing authorized native owner. No email-only matching or self-assignment. Keep customer, applicant and Admin sessions separate. Recheck live assignment and store scope at server reads and writes, including after revocation. Keep private responses uncached. Reuse the native store for its commerce data. Record the source of truth for setup progress and shop name, including how draft naming behaves before publication. Handle repeated assignment, duplicate saves and conflicting/stale updates consistently. Preserve existing supplier grants and direct commerce. Record the chosen backend contract before wiring the UI.

## Acceptance

On a fresh disposable deployment, register two synthetic applicants and explicitly assign only the intended one through the documented operator path. Show awaiting assignment → assignment → shop-name save → sign out → return → workspace → authorized product lookup. Demonstrate state persistence after restart; test invalid name, retry, repeated save and revoked/foreign/signed-out access. Review native Admin authorization independently. Record mobile and desktop captures for all three screens and relevant recovery states. Use installed design, motion, conversion, adaptive verification and Playwright skills, and the repository engineering standards. Run focused tests, lint, strict types, production builds and exact-head Foundation and Compose. Keep write-producing checks on disposable services. Leave the PR open for Astra; implementation acceptance and any retained deployment are separate decisions.
