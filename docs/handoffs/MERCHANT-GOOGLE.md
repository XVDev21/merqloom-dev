# Merchant Google access v1

Xyrel approved Google for merchant entry on 23 December 2026. A new registration creates a private applicant only. An operator still assigns the store by ID. [Role separation](../decisions/ADR-008-commercial-pilot.md) applies even when the same human signs in to the [buyer account](../architecture/BUYER_AUTH0.md) with Google. Xyrel authorized creation of a dedicated local merchant application in the same Auth0 tenant. No migration, deployment or production access is authorized.

## Amendment 2 · /sign-in only · 23 December 2026

Xyrel decided on 23 December 2026 that /sign-in is the only merchant entry endpoint for every use case. Where this amendment conflicts with Amendment 1 or the rest of this contract, it governs.

- /start is removed and answers 404. There is no redirect: the pilot has not launched and no published link uses it. Every link and redirect for account creation uses /sign-in?mode=create.
- The Google control links to /merchant-auth/google, which replaces /merchant-auth/start. Its behaviour is unchanged. /merchant-auth/callback and the tenant configuration do not change.
- The Sign in / Create account switch keeps its two ordinary links, so it still works without JavaScript.
  - With JavaScript it changes mode in place: no document navigation and no server round trip.
  - The URL (?mode=create) and the document title stay in sync through the History API.
  - Any error alert clears on switch.
- Motion on switch is limited to the parts that change: the switch indicator, and the mode-dependent heading, text and form labels.
  - It uses transform and opacity only, under 250 ms, with no layout shift, and is removed by prefers-reduced-motion.
  - The page's entrance animation runs only on first load.
- Password creation and sign-in keep their server actions, validation, generic messages and mode-preserving error redirects.

## Amendment 1 · single entry page · 23 December 2026

Xyrel decided on 23 December 2026 to replace the two entry pages with one page. Where this amendment conflicts with the rest of this contract, the amendment governs.

- /sign-in is the only merchant entry page. A small "Sign in / Create account" switch selects the password mode. The default is sign-in, and ?mode=create selects create. The switch is two ordinary links, so it works without JavaScript. The current mode is marked with aria-current. Any other mode value falls back to sign-in.
- /start answers with a permanent redirect to /sign-in?mode=create and forwards no other query. Every internal link to /start points to /sign-in?mode=create instead. Password error redirects return to the page in the mode the user submitted from.
- One full-width "Continue with Google" control serves both modes and links to /merchant-auth/start. Google signs a merchant in or creates one. A verified Google identity that is already known resumes its applicant. An unknown one creates one waiting applicant and opens /onboarding. An operator still assigns the store by ID, and assignment and revocation remain authoritative. This follows Google's guidance to create the account on first successful sign-in. Existence is decided only after the provider has proved control of the identity, so the page never reveals whether any account exists.
- The storefront sends every Google entry to the native register exchange (POST /auth/merchant_applicant/merchant-google/register), which resumes known identities and creates unknown ones. The native login exchange stays available, keeps "never provisions", and goes unused by the storefront. The private assertion format, the backend and its tests do not change.
- start-required is withdrawn. The fixed Google error codes are google, cancelled and unavailable. Every Google failure returns to /sign-in and keeps the mode only when it was verified. Otherwise it falls back to sign-in.
- Password behaviour is unchanged. The page sends sign-in and create to the existing native routes with the existing validation and generic messages, so neither mode discloses whether an email address is registered. Create mode explains that a shop still requires operator assignment. Sign-in mode tells password users to keep using their original method. Nothing offers to merge identities.
- Design uses the existing Console typography and sage tokens only, with no new colours. The Google mark uses Google's own brand colours as its branding guidelines require, and has visual weight equal to other options. Apple stays visible, disabled and marked "Unavailable".
- Motion is subtle and never essential: under 250 ms, transform and opacity only, for the mode switch, alerts and pressed or pending states. It causes no layout shift, and prefers-reduced-motion removes it. Every requirement in the accessibility paragraph below still applies.

The entry table and storefront interface below are superseded where they mention /start, /merchant-auth/login, /merchant-auth/register or start-required.

## Entry and return

| Entry | Verified Google identity | Outcome |
| --- | --- | --- |
| /start | New | Create one merchant applicant and open /onboarding in the waiting state |
| /start | Known | Resume that same applicant without changing assignment |
| /sign-in | New | Create no local identity or applicant. Return to /sign-in with a link to /start |
| /sign-in | Known | Rotate the merchant session and open /onboarding. Live assignment and revocation remain authoritative |
| Either | Already signed in as an applicant | Resume onboarding without switching accounts |
| Either | Cancelled, expired or invalid | Return safely to the entry page with retry and password access. Never issue a session on failure |

Keep the existing email form, validation, appearance control and alternate entry link. Use the Console's existing typography and sage palette. Place a full-width “Continue with Google” control above a labelled email divider. Keep “Continue with Apple” visible as a disabled button marked “Unavailable”, with no destination or handler. Explain on registration that a shop still requires operator assignment. Give existing password users guidance to keep using their original method. Never offer to merge identities. When Google is unavailable, show a disabled control and keep email usable.

Provide visible keyboard focus, stable controls at least 44 CSS px high, readable errors with an alert and no raw provider diagnostics. No essential motion or JavaScript dependency. Preserve contrast in System, Light and Dark, reduced motion, and 320 px reflow at 200% text.

## Boundaries

Use the installed Auth0 Next.js SDK. Pin the configured application origin, Google connection and merchant callback. Do not route through the buyer callback. Keep separate merchant transaction and SDK cookie names and paths, state, nonce and PKCE. Require interactive authentication on merchant entry. A buyer login, SDK cookie, email match or shared Auth0 SSO session alone never creates a merchant session. Bind the requested intent to the verified transaction. Never infer registration from callback query parameters.

In loopback development, a Google start from 127.0.0.1:18000 must reach the configured localhost:18000 origin before transaction cookies are set. Only allow the explicit loopback pair and matching port. Do not forward the incoming query, return target or cookies between origins. Use a fixed same-origin destination thereafter. No alias redirects on callbacks, no wildcard callbacks and no weakening Origin checks. Keep password forms on their existing origin.

Use Auth0's verified issuer and stable Google subject within a merchant-only namespace. Require verified email for display, never for identity or assignment. Reject non-Google identities, unverified or missing claims, invalid audience, state, expiry, nonce or signature, mixed credentials and cross-role tokens. See [Auth0 user identification](https://auth0.com/docs/manage-users/user-accounts/identify-users). No automatic linking even to a same-email merchant password account.

Keep tokens, assertions and secrets server-side. Use the existing short-lived opaque applicant session and logout invalidation. Do not create a second persistent login through the SDK. Keep buyer cookies, cart, customer, native Admin and existing merchant passwords untouched. Send private, no-store responses. Never log codes, tokens, provider errors, personal data or callback queries. Disable Google safely when configuration is absent.

## Storefront interface

- Render a plain anchor to /merchant-auth/register on /start and /merchant-auth/login on /sign-in. No provider selector, client-supplied destination or popup. Keep one password form. Google is the only active social option. Local merchant sign-out uses the existing action without ending a buyer or global Google session.
- Handle only those two start routes and /merchant-auth/callback, GET only, with no caching or indexing. Redirect an allowed alias start with 303 to the exact canonical start before any SDK call. Unknown hosts fail closed. Never accept an alias callback. Do not rely on browser storage to convey registration intent.
- Return to the verified entry path with one fixed error code. Fall back to /sign-in if intent cannot be verified. Sonnet owns the following messages. Preserve all existing password error codes.

| error | Message |
| --- | --- |
| google | Google sign-in could not be completed. If you registered with a password, sign in with it. |
| cancelled | Google sign-in was cancelled. You can try again. |
| unavailable | Google sign-in is unavailable right now. You can still use your email and password. |
| start-required | To use Google for the first time, create a merchant account. |

Only offer start-required after the user has proved control of that Google identity. Keep the creation link visible. Do not disclose whether any account exists for the email address.

## Merchant exchange

Use the pinned SDK for OIDC validation with prompt=login and max_age=0. Test stale auth_time, local logout, Back and an interactive retry on a shared device. Discard the merchant SDK session cookie on the callback response. No global provider logout. Keep the existing explicit sign-out action before switching applicants.

Only after successful merchant validation, send a one-use signed assertion server-to-server to the native merchant-google provider under merchant_applicant. Allow only POST login and register. Bind audience, issuer, Google subject, verified email, intent, nonce, issue time and expiry to the signature. Limit lifetime to 30 seconds. Atomically consume a nonce once across workers and fail closed on storage failure. Native Medusa issues the applicant token. Do not implement custom ID token verification. Login never provisions an unknown identity. Registration retries must converge to one applicant.

Disabling merchant Google must refuse existing Google sessions while preserving password access. Re-registration cannot undo revocation. Auth0-side account blocking may leave a local session active until expiry, at most 1800 seconds. Verify immediate local assignment revocation separately.

## Verification and release

Use a synthetic issuer and synthetic accounts in an unpublished disposable runtime. Guard all writes before fixture setup. Demonstrate the missing controls and rejected provider on the base first. Prove both starts, disabled and partial configuration, alias handling, canonical callback, interactive login, cancellation, tampering, replay, wrong provider, session rotation, sign-out and Back, expiry, concurrent registration, repeat after interruption, waiting, explicit assignment and revocation. Verify that a same-email password applicant, buyer and Admin remain independent. Prove no order, cart, assignment, operator or customer mutation. Keep the existing merchant and buyer regressions. Capture redacted desktop and phone evidence. Run lint, types, builds, focused tests and the four hosted checks on each final head.

Use a dedicated Regular Web Application named Merqloom Merchant Console with only http://localhost:18000/merchant-auth/callback as callback. Leave the buyer application unchanged. Require distinct client IDs, secrets and cookie namespaces. Use the existing Google connection. Apple remains disabled. Never put credentials in Git. Confirm live Google consent with Xyrel separately. Local sign-in availability requires both a working callback and the server configuration. Turning merchant Google off must leave email and buyer sign-in operational. No implicit production release.

## Proposed implementation lanes

Amendment 1 lanes: Sonnet also owns sign-in/page.tsx, start/page.tsx and actions.ts in apps/storefront/src/app/(merchant)/, the /start links in apps/storefront/src/app/page.tsx and apps/storefront/src/app/help/chapters.ts, and the /start expectations in scripts/merchant-setup-integrated-browser.js and scripts/public-copy.test.mjs. Astra's MG-I serves the single /merchant-auth/start route with register intent, instead of the separate login and register start routes. The Opus backend lane is unchanged.

Astra publishes the exact accepted main SHA, worktrees, pins and writer allocations in a dated START after contract merge. No overlapping edits. Opus and Sonnet review each other and the integration. Astra reviews both and submits the combined result for Xyrel's explicit merge decision.

- Sonnet owns apps/storefront/src/app/(merchant)/access-form.tsx and merchant.module.css in that directory, scripts/merchant-google-panel.test.mjs, scripts/merchant-google-browser.js and docs/verification/MERCHANT-GOOGLE-BROWSER.md. Use the server-only merchantGoogleEnabled() from ./google-config. Do not import provider credentials into client components.
- Astra owns apps/storefront/src/app/(merchant)/google-config.ts, google-auth.ts and session.ts in that directory, apps/storefront/src/proxy.ts, compose.yaml, .env.example, scripts/merchant-google-flow.test.mjs and docs/architecture/MERCHANT_GOOGLE.md. Astra also owns scripts/local-env.sh for separate merchant SDK and assertion secrets. Never reuse buyer credentials. Add an explicit default-off merchant switch. Keep buyer routes unchanged.
- Opus owns the Medusa merchant provider, actor allowlist, identity validation, guarded runner, backend isolation tests and API evidence. Pin each path and the private exchange format before release. No new dependency or migration without a separate review.
