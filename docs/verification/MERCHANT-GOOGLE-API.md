# MG-S · Merchant Google exchange · API verification

Lane: MG-S (Opus, continuity for Astra per `20261223T0645Z-MG-CONTINUITY.md`). Contract: `docs/handoffs/MERCHANT-GOOGLE.md`
at accepted main `509813120266a0e64304ca57511826c7028aae13`. Branch `feat/merchant-google-api`. Self-acceptance is not
claimed. Review and merge belong to the released reviewers and Xyrel.

## Scope

Only the eight MG-S paths in the START are changed:

| Path | Change |
| --- | --- |
| `apps/backend/src/providers/merchant-google/index.ts` | New native `merchant-google` auth provider |
| `apps/backend/medusa-config.ts` | Registers the provider and adds it to `merchant_applicant` only when fully configured |
| `apps/backend/src/api/merchant/auth-method.ts` | Allows only the two merchant-applicant POSTs, each with an exact `{assertion}` body |
| `apps/backend/src/api/merchant/applicant/identity.ts` | Exactly one merchant credential; a Google credential counts only while enabled and from the pinned issuer |
| `scripts/merchant-google-api.test.mjs` | Producer tests |
| `scripts/merchant-google-runner.mjs` | Guarded disposable runner with a red-baseline mode |
| `scripts/test-fixtures/merchant-oidc.mjs` | Synthetic merchant issuer for the later combined browser run (not exercised here) |
| `docs/verification/MERCHANT-GOOGLE-API.md` | This record |

No dependency, lockfile, migration, storefront, tenant or configuration change. The storefront producer (MG-I) is
Astra's lane. These tests sign assertions with the pinned v1 format to stand in for it.

## Behaviour

- **Off by default.** The provider is registered only when `MERQLOOM_MERCHANT_GOOGLE=yes`, a valid `AUTH0_DOMAIN`
  hostname, a connection name, a 64-hex `MERQLOOM_MERCHANT_ASSERTION_SECRET` and a `redis://` or `rediss://`
  `REDIS_URL` are all present. Partial or malformed settings mean off. The backend never crashes on bad settings.
- **Assertion v1.** `v1.<base64url JSON>.<hex HMAC-SHA256>` over the UTF-8 literal `v1.<payload>`, keyed with the
  decoded 32-byte secret and compared in constant time.
  - It needs exactly the ten pinned keys, and `aud` must be `merqloom:merchant-applicant`.
  - `iss` must be the pinned `https://<AUTH0_DOMAIN>/`, and `sub` must match `^google-oauth2\|[\x21-\x7e]{1,150}$`.
  - `email` must be lowercase, at most 254 characters, with `email_verified:true`. `intent` must match the route,
    and `nonce` must be 64 hex.
  - `iat` and `exp` are integer seconds, with a lifetime of at most 30 s. An `iat` more than 5 s ahead is rejected,
    and so is anything after `exp`.
  - The body is limited to 2048 characters.
- **One use, across workers.** `SET merqloom:merchant-google:nonce:<nonce> 1 NX PX <(exp+6-now)·1000>` runs on the
  deployment Redis. It uses the framework's own `redis` client (resolved from `@medusajs/framework`, so there is no
  new dependency) with the offline queue disabled and 2 s timeouts.
  - The TTL covers the whole window in which the assertion could still be accepted.
  - Any storage error, timeout or a reply other than `OK` refuses the exchange.
  - There is no memory fallback.
- **Identity.** The entity is `iss + sub`, the merchant provider namespace. Email is display and contact only and never
  selects or links an identity.
  - Login with an unknown subject returns `401 Registration required`, but only after a valid, freshly consumed
    assertion. The storefront maps this to `start-required` on `/sign-in`.
  - Every other failure returns `401 Authentication failed`.
  - Login never creates anything.
  - Registration resolves a known subject. Otherwise it creates the identity with
    `provider_metadata {issuer, connection}` and `user_metadata {email}`. When a concurrent registration commits first
    it converges on that identity.
  - `validateCallback` always fails, and there is no GET entry.
- **Routes.** Only `POST /auth/merchant_applicant/merchant-google` and `.../register` exist, and only while enabled.
  - Every other actor, method or path under `merchant-google` returns 404. That includes `/callback` and the
    customer and user actor types.
  - A body other than exactly `{assertion: string ≤ 2048}` returns 400.
- **Switch-off.** `applicantIdentity` refuses Google credentials once settings are incomplete, so existing Google
  sessions get 401 immediately while password sessions continue.

## Commands and results

Every run used `node scripts/merchant-google-runner.mjs` from the clean worktree at the stated HEAD.

- **Image.** A Docker build of the repository `dependencies` target with pinned Node 22.23.4 and pnpm 10.11.1.
- **Network.** One `--internal` network with no published ports.
- **Database.** A tmpfs `postgres:16-alpine` database `mq_mg_api`, marked `merqloom.mg_api=enabled` before any test
  write.
- **Redis.** `redis:7-alpine`.
- **Synthetic data.** The issuer host `merchant-issuer.test` is never resolved. Secrets are random per run. Accounts
  are synthetic `@example.test` addresses.
- **Lock and cleanup.** The heavy lock `.git/merqloom-handoffs/mg-heavy.lock` is taken atomically and released.
  Cleanup is label-based and verified at the end.

### Red baseline

- **Run:** HEAD `be2c58ea7b71ad6ab7ff12bbadb0e888420906ef` (tests and runner only, over accepted main), with
  `--baseline`.
- **Result:** with the switch on, all five `on` tests failed (0/5) with `404` from the absent provider.
- **Exit and cleanup:** runner exit 0 (expected failure confirmed). Cleanup verified.

### Green

The run at HEAD `127b88e3c377f73b239b9c4eb516637be84b4759` exited 0, and cleanup was verified.

| Stage | Result |
| --- | --- |
| prepare: frozen install, migrations, backend lint, typecheck, build | pass. Lint has 0 errors. Its warnings are identical to the base, all in three untouched `src/scripts` files |
| pure: settings (off, partial, malformed) and 28 claim, 8 envelope and boundary vectors | 2/2 |
| off: provider absent, `/auth/user/providers` unchanged, password register, bootstrap and login unchanged | 1/1 |
| partial: switch on, assertion secret missing | 1/1 |
| on: login never provisions; registration, bootstrap, refresh and read; known and interrupted converge | 1/1 |
| on: six concurrent uses of one assertion give exactly one 200; three concurrent first registrations give one identity and one applicant | 1/1 |
| on: wrong intent, key, audience, issuer, database and Apple subjects, unverified, stale, future, extra claim and malformed bodies are refused and write nothing | 1/1 |
| on: customer and user `merchant-google` 404; GET and callback 404; same email gives separate applicants; Google token 401 on Admin and on store with a valid publishable key; Admin token 401 on the applicant route | 1/1 |
| on: activation stays `waiting` until explicit assign; revoke gives `unavailable`; re-registration resumes the same applicant and stays `unavailable` | 1/1 |
| redis-down (this run's Redis container stopped): exchange refused, no identity, password still works | 1/1 |
| switch-off (backend restarted without the switch): existing Google token 401 on applicant and activation; exchange 404; password works | 1/1 |
| leak check: no assertion, subject or synthetic email in the backend log | pass (13 lines) |

Two earlier runs at `94aa868` and `83c41a6` stopped on harness defects, and both were fixed in separate commits:
- `env` options had been placed after assignments in the partial profile.
- The store isolation check sent no publishable key, so Medusa answered 400 before authentication.

No provider code changed between those runs and the green run.

## Limitations and risks

- **Not covered here.** The storefront, the OIDC login, `max_age=0` and `auth_time` enforcement, cookie handling,
  landings and the browser are MG-I and MG-U. `merchant-oidc.mjs` is added for that combined run and is not executed
  here.
- **Lifetime ceiling.** The nonce TTL bounds replay to the assertion lifetime plus 6 s. The 30 s lifetime is the
  ceiling.
- **Redis exposure.** Merchant Google availability now depends on Redis. When Redis is down, Google refuses and
  password sign-in continues. The Redis client is created lazily per backend process and recreated after a failed
  connect.
- **Leak check scope.** The check covers the backend log of the production server only. Redis and Postgres logs hold
  no assertion content, since only the nonce key is stored.
- **Redis client acceptance pending.** The `redis` client is reached through `@medusajs/framework`'s own dependency
  (`redis` 6.3.1 at the pinned framework). It is not declared in `apps/backend/package.json`. Under the START rule this
  needs recorded acceptance from Astra or Xyrel. If it is rejected, the fallback is a dependency review, never an
  in-memory store. A framework upgrade that drops `redis` would fail closed: Google is refused and passwords continue.
- **Clock skew.** Replay protection assumes every backend worker's clock is within 6 s of the others. The nonce TTL
  outlives `exp` by 6 s measured on the consuming worker.
- **No rate limit.** The exchange routes have no rate limit beyond the MAC, which is the same as the existing password
  routes. Abuse limits belong at the edge and are out of scope here.
- **Nonce burn.** A nonce stays consumed if the identity lookup or create that follows it fails. The user retries with a
  fresh sign-in. This is consistent with one-use.
- **Tenant work.** Tenant configuration (the dedicated application, the Google connection, the callback) is reserved to
  Astra, which must first check for an existing client. Nothing here touches a tenant.
- **Rollback.** Unset `MERQLOOM_MERCHANT_GOOGLE`, or revert this branch. No migration or data change needs reverting.
  Created Google identities stay inert while the switch is off.
