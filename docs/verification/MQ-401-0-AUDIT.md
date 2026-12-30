# MQ-401-0 audit (W1, W3 route table, W6)

**Status:** DRAFT. W3 is complete for review; W1 and W6 are in progress and marked below.
**Base:** main `959b072`. **Lane:** MQ-401-S (Sonnet). Read-only on source, manifests, migrations and Compose files; this document is the only file changed.
**Method:** every row below was read from source with the file and line shown. Nothing was run: no stack, no runner, no registry contact. "Expected" means the policy a runner should assert; "Today" says what the source shows, and is **predicted** wherever no run has measured it. The runner records the measured value and fails on a difference from this table (contract: runner exit rule).

## W3. Private, no-store and crawler policy: route table

### Policy the runner asserts

- **P1 private:** a private route's `Cache-Control` contains both `private` and `no-store`, on every status it can return (200, 3xx, 4xx, 5xx), including disabled-proof 404s and auth failures.
- **P2 public shop introduction:** `GET /store/shop-presentation` sends `no-store` only (on purpose, `api/middlewares.ts:52-54`) and `Referrer-Policy: no-referrer`.
- **P3 crawler:** a private **HTML page** carries `noindex` (a `<meta name="robots">` or `X-Robots-Tag`). A JSON API response needs no robots rule, except where the code already sends `X-Robots-Tag` (the presentation set), which then must keep sending it.
- **P4 public pages** (catalog, product, help, support): no private rule and no `noindex` expected. Whether to index them is a launch decision outside this slice (contract: sitemap and indexing wait for staging).
- **P5 next dynamic default:** Next emits `private, no-cache, no-store, max-age=0, must-revalidate` for pages that read request data or set `dynamic = 'force-dynamic'`. Rows that rely on it say "Next default" and the runner measures it; the code sets nothing.

### A. Storefront pages (Next, `apps/storefront/src`)

Matcher of the proxy: `/onboarding/:path*`, `/store/:handle` (one segment only), `/help/:path*`, `/store/account/auth/:path*`, `/merchant-auth`, `/merchant-auth/:path*` (`proxy.ts:102`). A path that the matcher does not match gets no proxy headers.

| ID | Route | Class | Expected Cache-Control | Expected robots | Today (source) | Gap |
| --- | --- | --- | --- | --- | --- | --- |
| A1 | `/` | public | none required | none | `app/page.tsx`, no header or robots code | none |
| A2 | `/store` | public | none required (Next default, `force-dynamic` at `store/page.tsx:18`) | none | no robots | none |
| A3 | `/store/[handle]` (published) | public | none required (`force-dynamic`, `[handle]/page.tsx:26`) | none | | none |
| A4 | `/store/[handle]` (missing product, 404) | public 404 | `private, no-store` | `noindex` meta | `proxy.ts:46` and `proxy.ts:20` | none |
| A5 | `/store/support` | public | none required | none | `support/page.tsx`, static | none |
| A6 | `/help`, `/help/[chapter]` | public | none required | none | `proxy.ts:83-89` (unknown guide answers a 404 page) | none |
| A7 | `/help/<unknown>` (404) | public 404 | `private, no-store` | `noindex` meta | `proxy.ts:46`, `:20` | none |
| A8 | `/roadmap` | public | none required | none | `app/roadmap/page.tsx` | none |
| A9 | `/store/account` | private | `private, no-store` | `noindex` | `proxy.ts:78`; `account/page.tsx:13` | none |
| A9 saved | `/store/account/saved-cart` | private | `private, no-store` | `noindex` | Protected saved cart, dynamic route | W3 |
| A10 | `/store/account/sign-in` | private | `private, no-store` | `noindex` | `force-dynamic` (`sign-in/page.tsx:9`); Cache-Control is the Next default (P5); **no robots rule** | **G-W3-1** |
| A11 | `/store/account/orders/[id]` | private | `private, no-store` | `noindex` | `force-dynamic` (`orders/[id]/page.tsx:9`); Next default; **no robots rule**; not in the proxy matcher (two segments after `/store`) | **G-W3-1** |
| A12 | `/store/cart` | private | `private, no-store` | `noindex` | `force-dynamic` (`cart/page.tsx:14`); Next default; **no robots rule**; the proxy passes it through (`proxy.ts:92`, `storeRoutes`) | **G-W3-1** |
| A12 review | `/store/cart/review` | private | `private, no-store` | `noindex` | Signed-in cart review, dynamic page | W3 |
| A13 | `/store/checkout` | private | `private, no-store` | `noindex` | `force-dynamic` (`checkout/page.tsx:16`); Next default; **no robots rule** | **G-W3-1** |
| A14 | `/store/confirmation` | private | `private, no-store` | `noindex` | `force-dynamic` (`confirmation/page.tsx:12`); Next default; **no robots rule** | **G-W3-1** |
| A15 | `/store/account/auth/*` | private redirect | `private, no-store` | none (redirect) | `proxy.ts:72`, `account/auth0.ts:15,114` | none |
| A16 | `/merchant-auth`, `/merchant-auth/*` | private redirect | `private, no-store` | `X-Robots-Tag: noindex, nofollow` | `proxy.ts:73-75`; `(merchant)/google-auth.ts:18` | none |
| A17 | `/sign-in` (merchant) | private | `private, no-store` | `noindex` | `(merchant)/sign-in/page.tsx`; not in the proxy matcher; **no robots rule**; Cache-Control is the Next default | **G-W3-2** |
| A18 | `/onboarding`, `/onboarding/presentation`, `/onboarding/publish`, `/onboarding/publish/versions`, `/onboarding/publish/versions/[number]`, `/onboarding/quote`, `/onboarding/preview` | private | `private, no-store` | `noindex, nofollow` header | `proxy.ts:51-71` sets `Cache-Control: private, no-store`, `X-Robots-Tag: noindex, nofollow` and `Referrer-Policy: same-origin` on every status, including the closed-profile 404; page metadata adds `robots` on four of them | none |
| A19 | `/onboarding/*` outside its proof profile | private 404 | `private, no-store` | `noindex, nofollow` header | `proxy.ts:65-70` | none |

### B. Storefront POST handlers (Next route handlers)

| ID | Route | Class | Expected Cache-Control | Expected robots | Today (source) | Gap |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | `POST /store/cart/action` | private redirect | `private, no-store` on the response | none | `cart/action/route.ts`: no header set in code | **G-W3-3** (measure first) |
| B2 | `POST /store/checkout/action` | private redirect | `private, no-store` | none | `checkout/action/route.ts`: no header set in code | **G-W3-3** |
| B3 | `POST /store/account/sign-in/action` | private redirect | `private, no-store` | none | `account/sign-in/action/route.ts`: no header set in code | **G-W3-3** |
| B4 | Merchant server actions | private | framework | none | `(merchant)/actions.ts` (Next server actions, `revalidatePath`) | measure only |

### C. Backend routes (Medusa, `apps/backend/src/api`)

All are JSON. P3 asks for no robots rule, except where shown.

| ID | Route and method | Class | Expected Cache-Control | Today (source) | Gap |
| --- | --- | --- | --- | --- | --- |
| C1 | `GET /store/shop-presentation` | public, proof-gated | `no-store` only, `Referrer-Policy: no-referrer`; 404 with the same headers outside the proof | `middlewares.ts:52-54,168` | none |
| C2 | `GET /merchant/applicant` | private | `private, no-store` on every status | set in the handler (`merchant/applicant/route.ts:5`) **after** `authenticate` (`middlewares.ts:141`), so a native 401 from `authenticate` carries no app header | **G-W3-4** (predicted) |
| C3 | `POST /merchant/applicant` | private | `private, no-store` on every status | handler `route.ts:12`; `authenticate(..., allowUnregistered)` at `middlewares.ts:138-140` runs first | **G-W3-4** (predicted) |
| C4 | `GET, HEAD, POST /merchant/applicant/activation` | private | `private, no-store` | header set before `authenticate` (`middlewares.ts:143`); error path `:273-278` | none |
| C5 | `GET, HEAD /merchant/applicant/setup` | private, proof-gated | `private, no-store`; empty 404 outside the proof | `middlewares.ts:148-153`, `setup/route.ts:8`, error path `:279-283` | none |
| C6 | `/merchant/applicant/presentation` and `/preview` (GET, HEAD, POST) | private, proof-gated | `private, no-store`, `X-Robots-Tag: noindex, nofollow`, `Referrer-Policy: no-referrer`, on every status | `presentationGate` (`middlewares.ts:26-37,156-161`) | none |
| C7 | `/merchant/applicant/publication` and `/publication/:number` | private, proof-gated | same set as C6 | `publicationGate` (`middlewares.ts:44-51,162-167`) | none |
| C8 | `/merchant/applicant/quote-request` and `/withdraw` | private, proof-gated | same set as C6 | `quoteGate` (`middlewares.ts:63-72,169-174`) | none |
| C9 | `POST /internal/buyer/session` | internal, private | `private, no-store` on every status | `internal/buyer/session/route.ts:39`; error path `middlewares.ts:267-272` | none |
| C10 | `POST /internal/buyer/transfer` | internal, private | `private, no-store` on every status | `transfer/route.ts:41`; error path `:262-266` | none |
| C11 | `GET /store/orders`, `GET, HEAD /store/orders/:id`, `POST /store/orders/:id/transfer/{request,accept,decline,cancel}` | private | `private, no-store` on every status | `privateOrderResponse` (`orders/access.ts:51`, matcher `middlewares.ts:176`); error path `orderUnavailable` | none |
| C12 | `POST /store/carts/:id/complete` | private | `private, no-store` | `carts/[id]/complete/route.ts:8`, `completion-access.ts:7`; error path `middlewares.ts:284-290` | none |
| C13 | `POST /store/supplier-proof/carts/:id/complete`, `GET /store/supplier-proof/availability` | private, proof-gated | `private, no-store` | `supplier-proof/carts/[id]/complete/route.ts:9`, `availability/route.ts:7` | none |
| C14 | `GET /admin/supplier/overview`, `/orders`, `/requests/:id`, `/imports/:id`; `POST /admin/supplier/imports`, `/requests/:id/retry` | private, Admin | `private, no-store` on every status, including 401 | `supplierAuthentication` sets the header before `authenticate` (`admin/supplier/access.ts:28-33`); fallback `middlewares.ts:312-316` | none |
| C15 | `GET, POST /admin/supplier/mappings`, `/mappings/:id` (+ `/adopt`, `/approve`, `/cost`, `/retire`), `GET /admin/supplier/exceptions` | private, proof-gated | `private, no-store`; empty 404 outside the proof | `c5Gate` (`middlewares.ts:75-80`), error path `:297-311` | none |
| C16 | `GET /admin/payment-proof/orders/:id`, `/sessions/:id` | private, proof-gated | `private, no-store`; empty 404 outside the proof | `paymentProofGate` runs before `authenticate` (`admin/payment-proof/owner.ts:22-29`) | none |
| C17 | `/auth/:actor/:provider/*` | private | `private, no-store` | `allowAuthMethod` only (`middlewares.ts:137`); **no cache header in app code**; native Medusa response | **G-W3-5** (measure) |
| C18 | Native Store reads and writes that return cart, order or customer data: `POST /store/carts`, `GET /store/carts/:id`, `POST /store/carts/:id/line-items`, `POST /store/payment-collections`, `GET /store/customers/me` | private | `private, no-store` | not set by app code; native routes keep Medusa defaults | **G-W3-5** (measure) |
| C19 | Native Store catalog reads: `GET /store/products`, `/store/regions` | public | none required | native | none |
| C20 | Native Admin API and the Admin UI: `GET /admin/users/me`, `GET /admin/orders`, `GET /app` | private | `private, no-store` on the API; the Admin UI shell is static | not set by app code | **G-W3-5** (measure) |
| C21 | `GET /health` | internal | none required | native | none |

### D. Leak check (the runner's "no secret, session or identity value in a public response")

For every public row (A1-A8, C1, C19, C21), a run with a signed-in buyer, a merchant applicant and a supplier owner must show these values nowhere in the body or headers: any bearer or session cookie value, `MERQLOOM_*` environment names or values, the database URL, the owner file path, a customer email, a raw `error_code`, or a stack trace. Error bodies use fixed codes (`middlewares.ts:297-311`). The supplier and order routes never return the raw supplier error code (C6-S `merchantReason`). This is read from source; the runner measures it.

### E. Gaps found (defects, not fixed here)

| ID | Defect | file:line | Proposed fix (later PR) |
| --- | --- | --- | --- |
| G-W3-1 | Cart, checkout, confirmation, order status and account sign-in pages have no `noindex` rule. They hold per-visitor content and rely on Next's default for `Cache-Control`. | `apps/storefront/src/app/store/{cart,checkout,confirmation}/page.tsx`, `account/orders/[id]/page.tsx`, `account/sign-in/page.tsx` | Export `metadata = { robots: { index: false, follow: false } }` from each page (as `account/page.tsx:13` does); consider one `store/(private)` layout so a new private page cannot forget it. |
| G-W3-2 | The merchant `/sign-in` page is outside the proxy matcher and has no `noindex`. | `apps/storefront/src/app/(merchant)/sign-in/page.tsx`, `proxy.ts:102` | Add `metadata.robots` to the page, or add `/sign-in` to the matcher with the private header set. |
| G-W3-3 | The three storefront POST handlers set no `Cache-Control` of their own. Redirect responses to a POST are not normally cached, but the policy is unstated and unasserted. | `store/cart/action/route.ts`, `checkout/action/route.ts`, `account/sign-in/action/route.ts` | Set `Cache-Control: private, no-store` on every response from these handlers. |
| G-W3-4 | `GET` and `POST /merchant/applicant` set the private header only inside the handler, so the native 401 from `authenticate` has none (predicted, unmeasured). | `apps/backend/src/api/middlewares.ts:138-141`, `merchant/applicant/route.ts:5,12` | Add the header middleware ahead of `authenticate`, as `activation` does at `middlewares.ts:143`. |
| G-W3-5 | Native Medusa routes that return cart, customer, auth or admin data have no app-set cache header (C17, C18, C20). | `apps/backend/src/api/middlewares.ts` (no matcher) | Measure first. If missing, add a matcher that sets `private, no-store` for `/auth/*`, the cart, customer and payment-collection store routes, and `/admin/*`. This is middleware, proposed only; the contract says no new middleware is built in this slice. |

### F. Notes for the runner's expectation table (`mq401-headers.test.mjs`)

- Assert the P1 directive set by containment (`private` and `no-store`), not equality: Next adds `no-cache, max-age=0, must-revalidate`.
- Rows with a profile gate (C5-C8, C13, C15, C16, A18-A19) need their proof profile running, or must be marked "not exercised". Outside the profile they return an empty 404 that must still carry the header.
- Each gap above is a **recorded defect** with its follow-up; a gap that disappears fails the run until the table is updated in a reviewed commit.

## W1. Code health and dependencies

**Label:** Audited (advisories: **gap recorded**). Nothing here edits a manifest or contacts a registry.

### W1.1 Advisory review: gap

- GitHub Dependabot alerts are **disabled** for the repository (`gh api .../dependabot/alerts` returns HTTP 403 "Dependabot alerts are disabled"); security updates are `disabled`; the dependency-graph SBOM endpoint returns 404. Secret scanning and push protection are `enabled`. There is no `dependabot.yml` under `.github/` (only `compose.yml` and `foundation.yml` exist).
- No offline advisory database exists in the repository or the pinned image. `pnpm audit` would contact the npm registry and was **not run**.
- **Decision for Xyrel (open):** enable Dependabot alerts in the repository settings, or approve one `pnpm audit` run from the lockfile (it sends public package names and versions only). Until then the advisory part of the MQ-401 "code health" criterion stays **open**; this audit does not claim it reviewed advisories.

### W1.2 Unused-dependency candidates

Method: for each `package.json` dependency, count references to the package name across source, scripts, configs, workflows and each package's own scripts (`~/mq401-scratch/deps.py`, a read-only grep, not part of the repo). A name with **zero references** is a *candidate*, not a finding: implicit users (Medusa build, Next, Tailwind plugins, type packages) do not appear as a string. Risk is rated for a removal attempt. Per the MQ-401 criterion, any removal needs its own approval and must be proved by a frozen install, the builds and affected regressions.

**`apps/backend/package.json`**

| Package | References | Why it may be unused | Removal risk |
| --- | --- | --- | --- |
| `jest`, `@swc/jest`, `@types/jest`, `@medusajs/test-utils`, `yalc`, `prop-types` | 0 | Medusa starter leftovers: the repository's tests are `node:test` files under `scripts/`, and `package.json` defines no `jest` script | Low; prove with `pnpm install --frozen-lockfile`, `medusa build` and the typecheck |
| `@swc/core` | 0 | Probably used implicitly by `medusa build` | **Medium**: do not remove without a build |
| `@medusajs/dashboard`, `@medusajs/admin-shared` | 0 | Needed implicitly by the Admin build (`src/admin/**`) | **High**: keep unless the Admin extension is dropped |
| `@medusajs/caching`, `@medusajs/draft-order` | 0 | Not named in `medusa-config.ts` | Medium: may be loaded by the framework by name; test with a build and the C6 runner before deciding |
| `react-i18next` | 0 | Admin extension peer, likely | Medium |
| `@types/node`, `@types/react`, `@types/react-dom`, `react-dom`, `typescript` | 0 by name | `tsc` and the type environment use them implicitly | Not candidates |

**`apps/storefront/package.json`** (a Medusa starter's commerce stack that this storefront does not import)

| Package | References | Notes | Removal risk |
| --- | --- | --- | --- |
| `@adyen/adyen-web`, `@stripe/stripe-js`, `@stripe/react-stripe-js` | 0 | Payment providers not used; checkout uses native Medusa and the mq-sim simulation | Low (and removing real-provider SDKs reduces the surface before staging) |
| `instantsearch.js`, `react-instantsearch`, `@medusajs/instantsearch-adapter`, `@types/react-instantsearch-dom` | 0 | Search UI not present | Low |
| `@medusajs/js-sdk`, `@medusajs/icons`, `@medusajs/ui-preset` | 0 | The storefront talks to the API by `fetch`; `tailwind.config.js` does not use the preset | Low |
| `@headlessui/react`, `@radix-ui/react-accordion`, `@radix-ui/react-slider`, `tailwindcss-radix`, `react-country-flag`, `clsx`, `lodash`, `@types/lodash`, `qs` | 0 | UI helpers not imported | Low |
| `pg`, `@types/pg` | 0 | A database driver in a browser-facing app | Low; confirm no server code uses it through a script |
| `@babel/core`, `babel-loader`, `ansi-colors`, `postcss`, `prettier` (`^2.8.8`) | 0 | Starter tooling; `postcss` is used through `postcss.config.js` by Next, so keep it | Low except `postcss` (keep) |
| `react-dom` (`19.0.5`), `@types/react*` (`19.0.5`) | 0 by name | Implicit | Not candidates |

**Root `package.json`:** `jiti` and `prettier` have 0 references by name. `jiti` is likely used by ESLint to load `eslint.config.ts` (keep); `prettier` has no script or config use (candidate, low).

### W1.3 Duplication and version skew

Read from `pnpm-lock.yaml`, no install:

| Item | Evidence | Risk |
| --- | --- | --- |
| Two React runtimes | `react@19.0.5` and `react@19.3.1`, and the same for `react-dom` (`pnpm-lock.yaml:7319-7442`); the storefront pins `19.0.5` (`apps/storefront/package.json`) while the root and backend use `^19.3.1`. `@types/react` is forced to one version by the root `overrides` | Medium: the storefront's runtime and its types are different versions |
| Two Prettier majors | `prettier@2.8.8` (storefront) and `prettier@3.9.6` (root) | Low |
| Three `@types/node` | 18, 20 and 22 in the lockfile; backend `^20.12.11`, storefront `^22.20.5`, Node pinned `>=22.23.4` | Low |
| Three `pg` | `8.20.0`, `8.23.0`, `8.23.1` | Low (transitive) |
| Two ESLint peer variants | `eslint@9.39.5` with two `jiti` versions | Low |
| Two `qs` | `6.15.3`, `6.17.1` | Low (transitive) |

**Proposed disposition (for Xyrel and a later PR, one manifest change each):** (1) a storefront cleanup removing the zero-reference starter packages, proved by a frozen install, `next build`, the typecheck and the C6 browser groups; (2) a backend cleanup of the Jest leftovers only; (3) align the storefront's React to the repository's one version. None of these is done here.

## W6. Recovery and migrations

**Label:** Audited. Read-only; nothing was run in this audit. Evidence cited from runs is as the run documents record it, and I did not repeat them.

### W6.1 Migration inventory

Eleven migration files in eight modules (`apps/backend/src/modules/*/migrations`). Every one **only creates tables** (no `alter table` on an existing table). Reversal: `down()` drops the tables in four files and **throws `NOT_ALLOWED`** in seven (to preserve data).

| Migration | Tables | `down()` | Loaded when (`medusa-config.ts`) |
| --- | --- | --- | --- |
| `supplier/Migration20261128044557` | `supplier`, `supplier_mapping` | drops | always (`:66`) |
| `supplier/Migration20261128072942` | `supplier_import_run`, `supplier_observation` | drops | always |
| `merchant-applicant/Migration20261210000100` | `merchant_applicant` | drops | always (`:67`) |
| `merchant-applicant/Migration20261212000100` | `merchant_activation` | drops | always |
| `buyer-ownership/Migration20261218000100` | `buyer_binding`, `buyer_binding_nonce` | **throws** | transfer proof (`:68`) |
| `buyer-ownership/Migration20261218000200` | `guest_transfer_intent` | **throws** | transfer proof |
| `merchant-presentation/Migration20261221000100` | `merchant_presentation_draft` | **throws** | presentation proof (`:69`) |
| `merchant-publication/Migration20261222000100` | `merchant_publication_pointer`, `_snapshot` | **throws** | publication proof (`:70`) |
| `merchant-quote/Migration20261224000100` | `merchant_quote_request` | **throws** | quote proof (`:71`) |
| `supplier-review/Migration20261224100000` | `supplier_mapping_review`, `_request`, `_audit`, `supplier_import_skipped` | **throws** | only on database `mq_c5` (`:45-57,72`) |
| `payment-proof/Migration20261224200000` | `payment_proof_event`, `payment_proof_refusal` | **throws**; its `up()` starts with a guard that refuses to run outside a database carrying the C4 marker (`payment-proof/gate.ts:36-47`) | only with the C4 proof flag on `mq_c4` or `mq_c5b` (`:49-51,73-76`) |

- **C5b-0 and C6 add no migrations.** The five dispatch-side tables (`supplier_proof_operation`, `supplier_proof_dispatch`, `_dispatch_attempt`, `_dispatch_cursor`, `supplier_proof_merchant_retry`) are created by the fixture `apps/backend/src/scripts/mq203a-routing-fixture.ts:28-82`, never by a migration. `foundation.yml` asserts they do not exist on the main database.
- **For a plain staged image** (no proof flags) the application migration set is `supplier` and `merchant-applicant` plus Medusa core. The proof modules are disposable-environment-only by design.
- **Earlier image on a newer schema:** all additions are new tables an older image does not reference, so an older image should run unchanged. **Read from source only; not run.** There is no recorded run of an older image against a newer schema.
- **Reversibility for rollback:** only the four dropping migrations can be reversed by `down()`, and they drop data. The seven throwing `down()`s mean a rollback of the proof modules is "keep the tables and ignore them", which matches their stated reason (preserve data). A staged rollback plan must say so.

### W6.2 One migration runner

- One command is used everywhere: `medusa db:migrate`. Compose dev: `scripts/container/backend-dev.sh:7` (called from `compose.yaml:53`). CI: `.github/workflows/foundation.yml:27`. Runners: `c1-transfer-matrix-runner.mjs:204`, `c2-integration-runner.mjs:566`, `c2-setup-runner.mjs:101`, `c3-runner.mjs:294,315,377`, `c4-runner.mjs:265,322`, `c5-runner.mjs:324,386`, `c5b-runner.mjs:231,312`, `c6-runner.mjs:401`, `merchant-google-runner.mjs:419,445,457`.
- **Gap G-W6-1:** the production image runs **no** migrate step: `Dockerfile:25` only runs `medusa start`. How a staged image obtains its schema is undefined. Proposed: a documented one-shot migrate job or entrypoint step run by the same command, decided with the deployment plan (not in this slice).
- Evidence the C4 guard holds: `c5b-runner.mjs:312-315` runs the migration against an unmarked database and expects the refusal.

### W6.3 Recovery evidence against the C7 criteria

C7 text (`TASKS.md:104`): staged image digests, single migration runner, recovery of interrupted payments and supplier operations, rollback compatibility, incident owner.

| C7 item | Evidence in source or records | Status |
| --- | --- | --- |
| Interrupted payment: replay, late and failed events | C4-0 event ledger: a replay of an id updates `deliveries`; a different digest is a conflict (`C4-0-PAYMENT-API.md:31`); a late authorized or captured event after a cancellation is refused (`payment-proof/rules.ts:86-88`); a signed failed event reads as payment failed (C6 D1, `order-state/read.ts`) | Evidenced in disposable runs (C4-0, C6 runner records). Real provider recovery waits for a provider |
| Payment verified before sending | C5b-0 D5: the send path rechecks payment after the lease read and before allocation (`C5B-0-DISPATCH-API.md:75`); triggers `order.placed` and `payment.captured` (`:74`) | Evidenced |
| Interrupted supplier operation: lease and retry | 45 s lease with a token (`supplier/proof-dispatch.ts:108-115`), a request key, an attempt ceiling of 3, and a one-minute reconcile job (`jobs/reconcile-supplier-proof-dispatch.ts:11`, disabled unless the dispatch flag is on at `:6`) | Evidenced in disposable runs |
| Kill and restart | C6 fault F-c: SIGKILL while acceptance is held converges to one of everything with the same request key (`scripts/c6-faults.test.mjs:184`); `C6-RUNNER.md:73` records `restart` 1 passed, 0 failed | Evidenced by the runner record; I did not repeat it |
| **Native fulfilment-link recovery** | The read marks a request whose fulfilment link is broken as `reconcile` (`api/admin/supplier/requests.ts:65-68`) and the merchant is told to contact the operator (`admin/routes/suppliers/page.tsx`). There is **no automated relink** | **Open gap G-W6-2** (named in `MQ-301.md:76`) |
| **Asynchronous-worker recovery** | Redis holds sessions, workflow and event state and is outside any database dump. The `order.placed` subscriber and the job run inside the Medusa process (`MEDUSA_WORKER_MODE` does not stop subscribers on 2.23.0 per `C5B-0-RUNNER.md:37`) | **Open gap G-W6-3**: lost events are recovered only by the reconcile job, which exists for the simulation profile only |
| Image digests, incident owner | Outside this slice (no staging) | Waits for staging |
| Rollback compatibility | See W6.1 | Audited, not run |

### W6.4 What a restored copy must not do

A restore into a new database must not, before the checks finish: run the one-minute reconcile job or the `order.placed` / `payment.captured` subscribers (they can submit a pending request and change `attempts`); send any supplier order or call any provider; start a backend with the dispatch flag on against a copy of live-like data without the dispatch-table checksum taken first. The contract's W5 procedure covers these by reading with a one-shot script; the audit adds the one risk above: a stock backend start runs the job.

### W6.5 Defects and gaps register (this section)

| ID | Gap | file:line | Proposed follow-up |
| --- | --- | --- | --- |
| G-W6-1 | No migrate step in the production image | `Dockerfile:25` | Add a one-shot migrate job or entrypoint step with the deployment plan |
| G-W6-2 | No automated recovery for a broken native fulfilment link | `api/admin/supplier/requests.ts:65-68`; `MQ-301.md:76` | A reconcile path that re-links or marks, designed with the supplier pilot decision |
| G-W6-3 | Event and worker recovery rely on Redis and a simulation-only job | `jobs/reconcile-supplier-proof-dispatch.ts:6,11` | Define the worker topology and recovery in the staging plan |
| G-W6-4 | No recorded run of an older image on a newer schema | n/a | Run it once on a disposable pair of images at C7 |

## Limits of this audit

- **Not run:** no stack, runner, build or install. Every statement is read from source, the lockfile or the run records, with the file and line given.
- **Not contacted:** no registry, no `pnpm audit`; the two `gh api` reads (alerts and settings) touched only GitHub's repository settings.
- **Unused-dependency counts** are string matches. A zero is a candidate, not proof.
- **Header and body-limit results** are predictions until the runner measures them.
