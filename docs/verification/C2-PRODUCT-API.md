# C2-Products P1 · boundary and runner verification (Opus P1-S)

21 December 2026. Contract: [C2-PRODUCT.md](../handoffs/C2-PRODUCT.md) v1 at `e0da0f2adfd80790fb55d4b1e241909996318291`. This is disposable verification only. Nothing here activates, publishes or deploys anything.

## What P1-S adds

| Path | Purpose |
| --- | --- |
| `scripts/merchant-product-boundary.test.mjs` | The contract's single Admin destination matcher with its positive and framework-asset controls, operator catalog fixtures, and the `surfaces`, `actions` and `api` stages (S-1 to S-9) |
| `scripts/merchant-setup-integration.test.mjs` | Legacy positive Admin-link assertions replaced by negative ones; P1 browser preparation steps |
| `scripts/c2-integration-runner.mjs` | P1 writer-table reservations, base `e0da0f2`, product stages, retail and origin storefront profiles, and the 22-phase browser block agreed with Sonnet |

### The matcher

One function, `exposures()`, is used by the HTTP suite and the boundary stages. The browser specs implement the same rule separately (Sonnet).

- **Rejected:**
  - any URL whose origin is a configured Admin origin (`http://127.0.0.1:19000`, or the sentinel `https://operator-console.c2.example.test`);
  - any parsed path equal to or below `/app` or `/admin`;
  - a root-relative `/app` or `/admin` after a delimiter;
  - the bare Admin host;
  - bearer or JWT-shaped credentials;
  - named session secrets in bodies.
- **Decoding:** values are decoded from JSON and HTML escaping first, so RSC payloads are covered.
- **Allowed:** framework assets such as `/_next/static/chunks/app/…`, because `/app` there follows a path segment.
- **Controls:**
  - 13 rejected samples (escaped, relative, header, cross-origin `/app` and credential forms);
  - 10 allowed samples (framework chunk, `/apple`, `/applications`, storefront and backend URLs, cookie clearing).

## Cases (contract proof and acceptance)

| Id | Stage | What is proven |
| --- | --- | --- |
| S-1 | `surfaces` ×3, `actions` | Merchant routes are clean, with and without `RSC: 1`. Routes covered: signed out, sign-in, unknown session, waiting, workspace, name editor, presentation editor, preview. Each is checked for body, every header and every `Set-Cookie`. The storefront runs with the origin configured as the real Admin, as a sentinel, and unset, and the normalized HTML is identical across all three. Scriptless server-action responses are clean: name save, invalid, stale revision, expired session; presentation save, invalid, preview intent; sign-out. The two saves are confirmed to have reached native state. All 22 proxied setup, activation, presentation and preview failure modes are clean for all four routes in HTML and RSC. |
| S-2 | browser (Sonnet) | Network destinations, rendered and serialized output, in `merchant-product-browser.js` |
| S-3 | `api` | Native Admin GET and POST refuse each of these with 401: applicant A, waiting applicant B, an expired applicant JWT, a buyer, and an applicant `/auth/session` cookie. Applicant credentials fail on `/auth/user/*`. |
| S-4 | `api` | Operator bearer, operator session and buyer each get a 401 on every merchant GET and POST, with the unauthenticated body byte for byte. Operator credentials fail on the applicant login. |
| S-5 | `api` | An applicant and an operator registered with the same email have two auth identities and no cross link in `app_metadata`. Each credential fails on the other actor's login. Neither reaches the other's routes. There is no assignment by email. |
| S-6, S-7 | `api` | After each native Admin API change by the operator, the next merchant read shows, in order: `PRODUCT_REQUIRED`, then draft (`DRAFT_ONLY`; counts 1/0/0; absent from preview and Store API), then published PHP (`PRICE_MISSING_USD`), then USD-priced (stock done), untracked (`STOCK_UNMANAGED`), backorder (`STOCK_BACKORDER`), zero stock (`STOCK_NONE`), unlinked location (`STOCK_NO_LOCATION`), supplier (`SOURCE_NOT_DIRECT`), eligible (preview and Store API list it), null region (`REGION_NOT_PH_USD`), withdrawn (removed from preview and Store API on a fresh read), and republished. Every storefront render along the way is matcher-clean. |
| S-8 | `api` | Whole-schema fingerprints (count and row hash per table) and `pg_stat` write counters are unchanged across three rounds of merchant GET and HEAD (A and B), storefront renders, denied Admin and merchant actions, and invalid or stale native and scriptless saves. A permitted name save changes only `merchant_activation`. A permitted presentation save changes only `merchant_presentation_draft`. |
| S-9 | `api` | Native revocation closes setup, presentation and preview. Storefront routes show no name, product or request. Admin still refuses the applicant. Operator products are unchanged. The single slot is not reassigned. |

**Legacy C2-I changes.**
- "Next step: Products" now requires "Ask your operator", the first-product request exactly once in visible markup, and no exposure with the origin configured.
- With setup off, the page shows the operator explanation, with no "Manage products" and no exposure.
- Every former `adminLinks` check uses the matcher.

## Evidence

Runner: `node scripts/c2-integration-runner.mjs [--app <sha> --browser <sha>]` from a clean worktree. It runs on disposable containers on an internal network, with no published ports, under the common `c2-heavy.lock`. Cleanup is verified at the end of every run. Node 22.23.4 and pnpm 10.11.1 come from the pinned image. Synthetic identities only (`*@c2.example.test`).

| Run | Harness | App | Browser | Result |
| --- | --- | --- | --- | --- |
| baseline | c0fd088 | none (e0da0f2) | none | **Red, as required.** `suite on` fails because the base shows the old Products and Admin guidance, not the operator request. prepare, presentation API and matcher controls pass. |
| 1 | c0fd088 | a791608 | f920752 | Harness fault: the request count included Next's inline RSC copy. Fixed in e925930 (visible markup only). |
| 2 | e925930 | a791608 | 018377b | Harness fault: `env -u` came after the assignments. Fixed in c1d8541. |
| 3 | c1d8541 | a791608 | 018377b | Boundary, C2-I 8 and C2-P 16 pass. P1 `guide-product` failed on a spec false positive (`/Publish/` over the v1 checklist). Fixed by Sonnet in 3615d5e. |
| 4 | c1d8541 | a791608 | 3615d5e | 5 P1 phases pass. `guide-draft`: the storefront had no publishable key, so the retail lookup fell through to a 200. Fixed in dd960c7. |
| 5 | dd960c7 | a791608 | 3615d5e | 14 P1 phases pass. `guide-preview`: commercial retail selected PHP without account mode. Fixed in fafbb33 (account-usd flags). |
| 6 | fafbb33 | a791608 | 3615d5e | Same `guide-preview` finding. Sonnet moved the published control to a fresh context with `goto`, as C2-P does, in bcddc7b. |
| **7** | **fafbb33** | **a7916081cab57ee696689b15781bb3d99c7f28b6** | **bcddc7bcbe504bc36464b165dca33f241b5adc73** | **Exit 0, all green.** prepare (lint, types, builds, all unit suites on both overlays); C2-I HTTP guard, on, off and revoke; presentation API 17 with all its stages; P1 boundary S-1 to S-9; C2-I browser 8/8; C2-P browser 16/16; P1 browser 22/22. Captures are under `c2-*-captures-2815f54dc0473999` in the common handoffs directory (private). |

The 22 SetupView bodies are exercised by the unchanged `scripts/c2-setup-runner.mjs` (`node scripts/c2-setup-runner.mjs`, no arguments) on harness fafbb33. Neither P1 candidate changes any `apps/backend` path. Result: **exit 0**, with cleanup verified. The default-off and closed stages pass their guards. The proof stage passes "SetupView v1 against real native fixtures and every canonical response" with all 33 subtests, and its closed-route check is skipped by design while the proof is on, as in earlier C2-S1 runs.

## Limitations

- **Run 6 cause unresolved.** In run 6 an in-context `request.get` of `/store/desk-tray` answered 200 without the title, under flags identical to C2-P's. The fresh-context navigation used from bcddc7b passes. The original cause was not isolated, and no retail code reads request cookies.
- **SHIPPING_PRICE_NOT_USD** has no native fixture in the browser block. It is covered by the unit fixtures only.
- **Scope of the matcher.** It checks Admin destinations and credentials. Wording such as "Publishing" is the browser and UI lane's concern, and the contract scopes it to guidance.
- **No restriction on Admin ingress.** Removing links does not restrict Admin ingress, as the contract states. Staging ingress and any restricted console need separate decisions.
- **CI does not run** this disposable proof. Hosted Foundation and Compose cover lint, types, builds and the stack.

## Rollback

Withhold or revert the P1 pull requests, integration first. The harness changes are test-only, and no data, migration or configuration changes.
