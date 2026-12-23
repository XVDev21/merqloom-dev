# Merchant Google entry (MG v1)

Contract: [MERCHANT-GOOGLE.md](../handoffs/MERCHANT-GOOGLE.md), Amendments 2 and 1 govern. Backend exchange evidence: [MERCHANT-GOOGLE-API.md](../verification/MERCHANT-GOOGLE-API.md). Buyer sign-in stays separate: [BUYER_AUTH0.md](BUYER_AUTH0.md).

## Flow

1. /sign-in is the only entry page (/start is removed). It shows one "Continue with Google" link to /merchant-auth/google in both modes. It is a plain anchor, so it works without JavaScript.
2. `GET /merchant-auth/google` is served by `handleMerchantAuth` in `apps/storefront/src/app/(merchant)/google-auth.ts` via `proxy.ts`.
   - Merchant Google off or partly configured: 303 to /sign-in?error=unavailable. No provider call and no cookie.
   - Host is the loopback alias (127.0.0.1 ↔ localhost, same port, plain HTTP only): 303 to the exact canonical start. No query, return target or cookie crosses origins.
   - Any other host: 404.
   - A live applicant on this origin: 303 to /onboarding. Accounts never switch silently.
   - Otherwise the pinned Auth0 SDK (`@auth0/nextjs-auth0` 4.34.0) starts the merchant application's authorization request. It always uses `prompt=login`, `max_age=0`, `connection=<Google connection>`, PKCE S256, state and nonce. The incoming query is never forwarded.
   - The only cookie set is the transaction cookie `merqloom_merchant_tx_*`, on path /merchant-auth.
3. `GET /merchant-auth/callback` exists only on the canonical origin. An alias callback goes to /sign-in?error=google; unknown hosts get 404.
   - The SDK validates state, the transaction cookie, PKCE, the code exchange and the ID token: issuer, audience, signature, nonce, expiry, and `auth_time` against `max_age=0`.
   - The storefront then additionally requires all of:
     - issuer `https://<AUTH0_DOMAIN>/`;
     - a `google-oauth2|…` subject;
     - `email_verified === true`;
     - a well-formed email, which is lowercased.
4. Only after all of that does the storefront send a one-use, 30-second signed assertion (MG-S v1, intent `register`) server to server to `POST /auth/merchant_applicant/merchant-google/register`.
   - A known identity resumes; an unknown one is created.
   - The applicant is confirmed through `POST /merchant/applicant` and a fresh assertion, exactly like an interrupted password registration.
   - Native Medusa issues the token. The storefront never verifies an ID token itself.
5. The confirmed token goes into the existing short-lived opaque applicant session (`merqloom_applicant`, 1800 s, Redis).
   - Any previous session id is deleted, so the session rotates.
   - Response: 303 to `<origin>/onboarding`.
   - The SDK session cookie is never sent to the browser. There is no second persistent login, and no global provider logout ever happens.
6. Failures:
   - cancel goes to /sign-in?error=cancelled;
   - every other failure goes to /sign-in?error=google;
   - disabled goes to /sign-in?error=unavailable.

   The entry button carries no mode, so failures always return to sign-in mode. No provider detail, token, code or query is logged or displayed.

## Settings

All of these must be present for merchant Google to be on (`google-config.ts`). Anything missing means off.

| Setting | Where | Notes |
| --- | --- | --- |
| `MERQLOOM_MERCHANT_GOOGLE=yes` | storefront and backend | Explicit switch, default `no` |
| `APP_BASE_URL` | storefront | Canonical origin. HTTPS, or plain HTTP on loopback with `MERQLOOM_LOOPBACK_HTTP=true` |
| `AUTH0_DOMAIN`, `MERQLOOM_AUTH0_GOOGLE_CONNECTION` | storefront and backend | Shared tenant and existing Google connection |
| `MERQLOOM_MERCHANT_AUTH0_CLIENT_ID`, `MERQLOOM_MERCHANT_AUTH0_CLIENT_SECRET` | storefront | The dedicated "Merqloom Merchant Console" application. Must differ from the buyer client |
| `MERQLOOM_MERCHANT_AUTH0_SECRET` | storefront | 64 hex, SDK cookie encryption. Must differ from the buyer `AUTH0_SECRET` and from the assertion secret |
| `MERQLOOM_MERCHANT_ASSERTION_SECRET` | storefront and backend | 64 hex, assertion MAC key |

- `scripts/local-env.sh` generates the two 64-hex secrets into the private root `.env`.
- The merchant client ID and secret come only from the merchant application. Engineers never copy or transfer them.
- `compose.yaml` passes these values to the two services and defaults the switch to `no`.
- The merchant application's only callback is `<APP_BASE_URL>/merchant-auth/callback`. Locally that is `http://localhost:18000/merchant-auth/callback`.

## Switching off and rollback

- Set `MERQLOOM_MERCHANT_GOOGLE=no` (or remove it) and restart both services.
- The entry page then shows a disabled "Continue with Google … Unavailable" control. Email and password keep working.
- An existing Google-opened applicant session ends on its next /onboarding request, with /sign-in?error=unavailable. Its Redis entry carries a `:google` marker for this.
- The backend independently refuses Google identities while switched off.
- Buyer sign-in, carts, the native Admin and password merchants are unaffected.
- Full rollback: revert this lane's commit.

## Boundaries

- **Merchant only:**
  - SDK cookie names and paths are separate from the buyer's.
  - Routes, client and secrets are separate from the buyer's.
  - The callback never routes through the buyer callback.
- **No email linking:**
  - A same-email password applicant stays a separate account.
  - A buyer or Admin with that email is unaffected.
- **Assignment stays operator-only:** a new Google applicant waits for an operator to assign a store by ID.
- **Responses:** every /merchant-auth response is `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: no-referrer`.

## Known limits

- **Exact Host.** The request `Host` must equal the host of `APP_BASE_URL` exactly; otherwise the routes answer 404, failing closed. A reverse proxy in front of the storefront must preserve `Host`. The pinned Compose setup does.
- **Already signed in.** An applicant already signed in on this origin, by password or Google, who presses "Continue with Google" goes straight to /onboarding. That Google identity is not linked to the account and the account does not switch. To use another account, sign out first.
- **Switch-off on POST.** The immediate "unavailable" redirect runs on GET /onboarding requests only. A form POST made with a Google session after switch-off is refused by the backend (401). The action's existing expired path then redirects: to an /onboarding page for shop name and presentation, or to /sign-in for publication. The next GET of any /onboarding page ends the session with the same message.
- **Next rewrites redirects.**
  - Next 16 builds the proxy's request URL from its own listen host and port, not from `Host`. A Location on that host and port is rewritten to a relative path.
  - Refusals target `request.nextUrl` on purpose, so they always stay on the origin the browser is using.
  - The alias-to-canonical start needs a public port different from Next's listen port, as in Compose: 18000 maps to 8000. A plain `next start` serving the canonical port directly cannot move the alias to canonical. The runner mirrors Compose, forwarding 8000 to 8100.
- **In-memory SDK client.** The merchant SDK client is cached in memory, keyed by its settings, which include secrets. That key and the client are never logged or serialized.
- **Synthetic issuer only.** The verification issuer is a local fixture. A live check of the real merchant application, its callback and the tenant's Google connection stays with Astra.

## Verification

`node scripts/merchant-google-runner.mjs --ui <MG-U sha>` runs everything below on an unpublished disposable network, using the synthetic issuer `scripts/test-fixtures/merchant-oidc.mjs`:

- builds, lint, types and the panel test;
- the HTTP flow stages in `scripts/merchant-google-flow.test.mjs` (off, partial, on, switch-off);
- the MG-U browser phases;
- screenshots;
- a log leak check.

`--flow-baseline` shows the on stage failing before MG-I existed. Live tenant verification and live Google consent stay with Astra and Xyrel.
