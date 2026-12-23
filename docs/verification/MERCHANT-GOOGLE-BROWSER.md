# MG-U · Merchant Google entry pages, browser verification

Sonnet, 23 December 2026. Contract [MERCHANT-GOOGLE.md](../handoffs/MERCHANT-GOOGLE.md) (merged in #105 at `5098131`). Scope: the Google control, the divider, the fixed messages and the disabled Apple control on `/sign-in` and `/start`. The provider, the SDK routes and the callback are other lanes.

Status: **component test passes; all browser phases written, none run.** No browser, build or runner step has executed this lane. Do not read this record as acceptance.

## What changed
- `apps/storefront/src/app/(merchant)/access-form.tsx`: a plain `<a>` (never `next/link`, which would prefetch the cookie-setting start routes) to `/merchant-auth/login` on `/sign-in` and `/merchant-auth/register` on `/start`, above the label "Or use your email" and the unchanged password form. When `merchantGoogleEnabled()` is false the control is a disabled button marked "Unavailable". Apple is always a disabled "Unavailable" button with no destination. Messages `google`, `cancelled`, `unavailable` and, on `/sign-in` only, `start-required` are fixed sentences in one alert; existing codes are unchanged; unknown codes fall to the existing default. `/sign-in` also says "Registered with a password? Keep signing in with your email and password."
- `merchant.module.css`: additions only (`.social`, `.methodNote`, `.divider`), existing tokens, 46px targets, no gradient or shadow, no hairline rule.
- `scripts/merchant-google-panel.test.mjs`: 11 static-markup tests, written first and red on the base.
- `scripts/merchant-google-browser.js`: phases `mg-on`, `mg-off`, `mg-partial`.

## Evidence so far
| Check | Result |
| --- | --- |
| `node --test scripts/merchant-google-panel.test.mjs` in `merqloom-dev-workspace:local` (Node 22.23.4, pnpm 10.11.1, no network, source mounted read-only) | 11/11. Base before the change: 4 pass, 7 fail (Google control missing) |
| `tsc --noEmit`, eslint on `(merchant)`, PostCSS parse | Clean, on a throwaway copy with a stand-in `google-config.ts` that is not in the branch |
| Browser spec syntax | Parses (`new Function`) |

The pinned `merqloom-buyer-dependencies:local` image was absent from this host; the workspace image has the same Node and pnpm.

## Dependency and interim overlay
The branch imports `./google-config` (server-only `merchantGoogleEnabled(): boolean`, Astra's MG-I path), which does not exist on this branch, so the lane alone does not compile. Opus's runner injects an interim, uncommitted overlay into the disposable worker only, labelled "INTERIM OVERLAY, not acceptance". Acceptance needs Astra's real `google-config.ts`.

## Browser phases (entry pages, guarded disposable runtime only)
Runner prep: storefront profile per phase (`mg-on` all settings present, `mg-off` switch unset, `mg-partial` switch on with the client secret missing), the synthetic applicant `merchant@c2.example.test` / `c2-synthetic-merchant-pass`, a new browser session, then `playwright-cli goto 'http://127.0.0.1:8000/sign-in?phase=<phase>'` and `run-code --filename=scripts/merchant-google-browser.js`. Each phase checks, on both `/sign-in` and `/start`:
- Exactly one Google link with the right href when on, none when off or partial (a disabled "Unavailable" button instead); Apple a disabled button with no destination; one `main form`; no rule, image or svg.
- Visual order Google, divider, email; the guidance sentence only on `/sign-in`; the operator-assignment sentence on `/start`.
- No horizontal overflow at 320 (with 200% text), 390, 768 and 1440; every Google, Apple and submit control at least 44 px and on screen.
- Keyboard: Google before the email field when on; disabled controls never focused; every focused control has a visible ring.
- Light and dark contrast of the two social controls (4.5, disabled 3).
- Without JavaScript: the Google anchor and the email form are present.
- The four fixed messages, one alert each; `start-required` only on `/sign-in` with the creation link; no provider text; no request leaves the storefront origin.
- `mg-off` and `mg-partial` also sign in with email and password and reach `/onboarding`.

## Callback phases (written against Opus's synthetic issuer; need Astra's MG-I routes, never run)
The provider is only `https://merchant-issuer.test` (Opus's `scripts/test-fixtures/merchant-oidc.mjs`: client `merqloom-merchant-disposable`, `/authorize` requires prompt=login, max_age=0, PKCE S256, nonce, state and connection google-oauth2). The spec presses the Google anchor, then the provider link by exact text, and checks the landing:
| Phase | Entry and provider link | Expected landing |
| --- | --- | --- |
| `mg-returning` | /sign-in, "Continue as returning merchant" (seeded `fixture-returning`) | /onboarding |
| `mg-new-register` | /start, "Continue as new merchant" | /onboarding (waiting) |
| `mg-new-signin` | /sign-in, "Continue as new merchant" | /sign-in, alert `start-required`, creation link, no session |
| `mg-refused` | /sign-in, "Stale sign-in", "Use another provider", "Unverified email" | /sign-in, alert `google`, no session each time |
| `mg-cancel` | /sign-in and /start, "Cancel" | same page, alert `cancelled` |
| `mg-back` | returning merchant, Sign out, then Back; then Google again | Back never shows the console; the second start reaches the provider login (no silent reuse) |
| `mg-host` | started on `http://127.0.0.1:<port>/sign-in`, press Google | reaches the provider with no merchant cookie on the alias |
| `mg-switch-a` then `mg-switch-b` | sign in with the returning merchant; the runner turns the switch off; open /onboarding | `/sign-in?error=unavailable` with the fixed message |
After each landing phase the spec reads `/fixture/stats`: `logout` must stay 0 (no global provider logout), and the buyer cookie `merqloom_store_account` must not exist. Runner needs: `merchant-issuer.test` resolvable from the browser, `/work/out/<phase>/` present, and the fixtures reset per phase.

## Not covered yet
- Concurrent registration, repeat after interruption, replay and tampering are backend and SDK vectors (Opus, Astra), not browser phases.
- The entry-page phases never click the Google control; the callback phases click it only against the synthetic issuer. A real Google or Auth0 tenant is never driven.
- Reduced motion has no motion to test (no transitions added); no-JS submission of the password form is covered by the existing P1 specs.

## Limits and rollback
Disposable synthetic data only; no secrets, tenant call or real login. Rollback: turn the switch off and revert `feat/merchant-google-ui`.
