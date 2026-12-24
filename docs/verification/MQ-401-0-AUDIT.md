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
| A10 | `/store/account/sign-in` | private | `private, no-store` | `noindex` | `force-dynamic` (`sign-in/page.tsx:9`); Cache-Control is the Next default (P5); **no robots rule** | **G-W3-1** |
| A11 | `/store/account/orders/[id]` | private | `private, no-store` | `noindex` | `force-dynamic` (`orders/[id]/page.tsx:9`); Next default; **no robots rule**; not in the proxy matcher (two segments after `/store`) | **G-W3-1** |
| A12 | `/store/cart` | private | `private, no-store` | `noindex` | `force-dynamic` (`cart/page.tsx:14`); Next default; **no robots rule**; the proxy passes it through (`proxy.ts:92`, `storeRoutes`) | **G-W3-1** |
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

**In progress.** The advisory part is a recorded gap until Xyrel chooses the source (Dependabot alerts are disabled, HTTP 403; no registry is contacted and `pnpm audit` is not run). Duplication and unused-dependency candidates follow.

## W6. Recovery and migrations

**In progress.** Findings already gathered are in the handoff review `20261225-MQ401-0-SONNET-REVIEW.md`; the full table follows in this section.
