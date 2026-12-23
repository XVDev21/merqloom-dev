# MG-U v1.1 · Single merchant entry page, browser verification

Sonnet, 23 December 2026. Contract [MERCHANT-GOOGLE.md](../handoffs/MERCHANT-GOOGLE.md) with Amendment 1 (single entry page, PR #107, open; only Xyrel merges it) on accepted main `5098131`. Release record `20261223T0805Z-MG-AMENDMENT-1.md`. Scope: the one entry page `/sign-in` with its Sign in / Create account switch, one Google control, disabled Apple, the fixed messages, subtle motion, and the retirement of `/start`. The provider, the SDK route `/merchant-auth/start` and the backend are other lanes (Astra's MG-I and Opus's #106).

Status: **component test passes (16/16); the browser phases are written and none has run.** Do not read this record as acceptance.

## What changed
- `(merchant)/access-form.tsx`: one page, two modes. A "Sign in / Create account" switch of two ordinary links (`/sign-in`, `/sign-in?mode=create`, `aria-current="page"` on the current one). One full-width plain anchor "Continue with Google" to `/merchant-auth/start` in both modes (never `next/link`), with Google's four-colour mark as an `aria-hidden` inline SVG at equal weight; a disabled "Unavailable" control with a muted mark when `merchantGoogleEnabled()` is false; Apple disabled with "Unavailable". "Or use your email" divides Google from the unchanged password form. Messages `google`, `cancelled`, `unavailable` plus the unchanged password codes; `start-required` is gone and falls to the default text. Create mode keeps the operator-assignment note; sign-in mode keeps "Registered with a password? Keep signing in with your email and password."
- `sign-in/page.tsx`: only the exact mode `create` selects creation. `start/page.tsx`: `permanentRedirect('/sign-in?mode=create')`, forwarding nothing. `actions.ts`: password failures return to `/sign-in` (sign-in) or `/sign-in?mode=create` (create) with `error=fields|credentials|service`; success is `/onboarding`.
- `app/page.tsx` and `help/chapters.ts`: the `/start` links now point to `/sign-in?mode=create`. `scripts/public-copy.test.mjs` and `scripts/merchant-setup-integrated-browser.js` expect the new destination. One comment string in `scripts/merchant-setup-integration.test.mjs` still says "through /start"; it is outside this lane and changes no behaviour.
- `merchant.module.css`: sage tokens only, no new colour (the Google mark carries its own brand colours inside the SVG). Motion lives in one `prefers-reduced-motion: no-preference` block: the page settles in (160 ms, opacity and a 6 px translate), the alert slides in (180 ms), pressed controls scale to 0.98 over 90 ms. Transform and opacity only, no layout change, nothing under reduced motion.

## Evidence so far
| Check | Result |
| --- | --- |
| Red baseline: the new panel test against the code before the change | 6 pass, 10 fail (switch, Google destination and mark, `/start` redirect, mode-aware redirects, link cleanup, motion CSS) |
| `node --test scripts/merchant-google-panel.test.mjs` after the change | 16/16, in `merqloom-dev-workspace:local` (Node 22.23.4, pnpm 10.11.1, no network, source read-only) |
| `tsc --noEmit`, eslint on `(merchant)`, `page.tsx` and `help`, PostCSS parse | Clean, on a throwaway copy with a stand-in `google-config.ts` that is not in the branch |
| `scripts/public-copy.test.mjs` | Not run: it fetches a running storefront (Opus's runner) |
| Browser spec syntax | Parses |

The pinned `merqloom-buyer-dependencies:local` image no longer exists on this host; the workspace image has the same Node and pnpm.

## Dependency and interim overlay
The branch imports `./google-config` (server-only synchronous `merchantGoogleEnabled(): boolean`, Astra's MG-I path), which does not exist here. Opus's runner injects an uncommitted interim overlay into the disposable worker only. Acceptance needs Astra's real file and `/merchant-auth/start`.

## Browser phases (guarded disposable runtime only)
Runner prep: the storefront profile per phase (`mg-on` all settings, `mg-off` switch unset, `mg-partial` switch on with the client secret missing), the synthetic applicant `merchant@c2.example.test` / `c2-synthetic-merchant-pass`, `/work/out/<phase>/`, then `playwright-cli goto 'http://127.0.0.1:8000/sign-in?phase=<phase>'` and `run-code --filename=scripts/merchant-google-browser.js`.

Entry-page phases check, in both modes: the switch links and `aria-current`; one Google link to `/merchant-auth/start` named exactly "Continue with Google" (none when off or partial, a disabled "Unavailable" button instead, with its accessible text printed for review); Apple disabled with no destination; one `main form`; order Google, divider, email; mode-specific notes and button names; no overflow at 320 (with 200% text), 390, 768, 1280 and 1440; 44 px targets; tab order switch, Google, email, password with disabled controls skipped and a visible ring on each; light and dark contrast (4.5, disabled 3); no-JS (the Google anchor, the email form, and the switch changing the mode); the three fixed messages as one alert each; no request leaving the origin. `mg-on` adds the `/start` 308 (with and without a hostile query) and motion: running animations use only opacity and transform, at most 250 ms, and none under reduced motion. `mg-off` also creates a password account: an existing address fails generically and stays in create mode, a new synthetic address reaches `/onboarding`. `mg-partial` signs in with the password. `mg-start` checks the redirect alone.

## Callback phases (against Opus's synthetic issuer; need MG-I's route; never run)
Provider `https://merchant-issuer.test` (client `merqloom-merchant-disposable`; `/authorize` needs prompt=login, max_age=0, PKCE S256, nonce, state, connection google-oauth2). The spec presses the Google anchor, then the provider link by exact text:
| Phase | Entry and provider link | Expected landing |
| --- | --- | --- |
| `mg-returning` | /sign-in, "Continue as returning merchant" (seeded `fixture-returning`) | /onboarding |
| `mg-new` | /sign-in?mode=create, "Continue as new merchant" | /onboarding (waiting applicant) |
| `mg-refused` | /sign-in, "Stale sign-in", "Use another provider", "Unverified email" | /sign-in, alert `google`, no session each time |
| `mg-cancel` | /sign-in and /sign-in?mode=create, "Cancel" | /sign-in with no `mode` (the control is identical in both modes, so the server never sees it), alert `cancelled` |
| `mg-back` | returning merchant, Sign out, Back; then Google again | Back never shows the console; the second start reaches the provider login |
| `mg-host` | started on `http://127.0.0.1:<port>/sign-in`, press Google | reaches the provider with no merchant cookie on the alias |
| `mg-switch-a` then `mg-switch-b` | sign in; the runner turns the switch off; open /onboarding | `/sign-in?error=unavailable` with the fixed message |
After each landing phase the spec reads `/fixture/stats` through the browser context: `logout` must stay 0, and the buyer cookie `merqloom_store_account` must not exist. An unknown identity on the sign-in mode no longer ends in an error: the single control creates one waiting applicant after provider proof (Amendment 1), which `mg-new` covers.

## Not covered
- Concurrent registration, repeat after interruption, replay and tampering: backend and SDK vectors (Opus, Astra).
- Rendered screenshots at 320, 390, 768, 1280 and 1440 in light, dark and system: Opus's runner renders them and sends them to Xyrel. "System" resolves to light or dark and is not a separate colour state.
- The entry-page phases never click the Google control; the callback phases click it only against the synthetic issuer. A real Google or Auth0 tenant is never driven.
- A server-action POST after switch-off (submit an onboarding form from a page loaded before the switch flipped): not driven. The phases are separate page loads, so the form would have to survive the runner's restart, and the outcome cannot be asserted without running it. The documented chain (backend 401, then `expired`, then the next GET of an onboarding page ends the session with `unavailable`) is covered at GET by `mg-switch-b`.

## Limits and rollback
Disposable synthetic data only; no secrets, tenant call or real login. Rollback: turn the switch off and revert `feat/merchant-google-ui`; `/start` returns by reverting this branch.
