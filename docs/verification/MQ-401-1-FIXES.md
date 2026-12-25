# MQ-401-1-S · Fixes record

Lane S (Sonnet). Contract: [MQ-401-1-HARDENING.md](../handoffs/MQ-401-1-HARDENING.md). Base: main `225cdf0`. Gaps from [MQ-401-0](MQ-401-0.md). 25 December 2026.

This record states what changed and what was run. The MQ-401 runner (Co-Engineer, lane T) is the proof on a real stack. Nothing here claims a stack run.

## What changed

| Gap | Change | Files |
| --- | --- | --- |
| G-W2-1 | One shared cap of 16 KB (`FORM_BODY_LIMIT`). `readCappedForm(request)` refuses a declared `Content-Length` over the cap without reading, and counts bytes of a body with no length, cancelling the stream at the cap. Over the cap the handler answers 413 with `Cache-Control: private, no-store`. Order: same-origin (403), then the cap, then the form. Empty and wrong-type bodies behave as `request.formData()` did. | `store/body-limit.ts` (new), `store/{cart,checkout}/action/route.ts`, `store/account/sign-in/action/route.ts` |
| G-W2-2 | `experimental.serverActions.bodySizeLimit: '64kb'` (Next default 1 MB). | `apps/storefront/next.config.mjs` |
| G-W3-1 | `robots: { index:false, follow:false }` in each page's existing `metadata`. No layout added. | `store/{cart,checkout,confirmation}/page.tsx`, `store/account/orders/[id]/page.tsx`, `store/account/sign-in/page.tsx` |
| G-W3-2 | The same in the merchant `/sign-in` `generateMetadata`, both modes. | `(merchant)/sign-in/page.tsx` |
| G-W3-3 | `redirectForm` sets the header on every 303. `privateResponse(status, body)` answers 403, 404 and 413. No bare `NextResponse` remains in the three handlers. | `store/form-security.ts` and the three handlers |
| G-W3-4 | `privateNoStore` runs first on `GET` and `POST /merchant/applicant`, ahead of `authenticate`, as `activation` does. | `apps/backend/src/api/middlewares.ts` |
| G-W3-5 | One `privateNoStore` middleware on `/auth{/*rest}`, `/store/carts{/*rest}`, `/store/customers/me{/*rest}`, `/store/payment-collections{/*rest}` and `/admin{/*rest}`. Also set in the `errorHandler` for a native failure on those paths (for example a missing publishable key), unless a handler already set its own value. Public catalog routes are unmatched. | `middlewares.ts` |

## Named residuals

1. **G-W2-2, status of an over-limit server action.** Read from Next 16.3.8 (the only copy on this host): `action-handler.js:942` leaves 413 as a TODO, so an over-limit action answers 500 whatever the limit. The limit only moves the threshold. Under the Opus ruling this closes as a recorded residual if the runner's ~70 KB post still answers 500 on 16.5.3, and is rechecked on each Next upgrade. No wrapper was written.
2. **G-W3-5, anonymous `/admin/*` 401.** The framework registers its own body parser, CORS and `/admin` auth before the sorted `defineMiddlewares` list (`@medusajs/framework` `http/router.js:155` sorts and registers ours last). Native `authenticate` answers an anonymous request directly with `res.status(401).json(...)` (`http/middlewares/authenticate-middleware.js:80`), so no middleware in `middlewares.ts` can touch it. Authenticated `/admin/*` answers and our own errors carry the header. Read from the code, not run. The runner measures it: absent means it is recorded like G-W2-2 and the ingress adds the header at staging. Present means fixed.
3. **SSE exception.** `GET /admin/workflows-executions/.../subscribe` writes its own head with `Cache-Control: no-cache` through `res.writeHead`, which wins over `setHeader`. Left as it is.
4. `/store/orders*` stays on `buyerOrderPath`. `/store/supplier-proof/*` and `/internal/buyer/*` were not changed (they set their own header).

## Deviations from the contract text

- The middleware is one function on five matchers rather than one entry. Medusa sorts matchers by tree, not array position. The test builds the real list, sorts it with Medusa's own `RoutesSorter`, registers it on an Express 5 router and checks the header is set before any later handler can stop the chain.
- The `errorHandler` addition is the only way to reach a publishable-key failure on `/store/*`.
- Q1 correction: the checkout "prepare" post carries six fields of up to 120 characters (about 2.5 KB percent-encoded). The 16 KB cap stands.

## Red first

`scripts/mq401-1-fixes.test.mjs`, 35 tests, committed before any fix at `b1ce0e4`.

- Red on `225cdf0`: 30 fail, 5 pass. The five passes are the public-route guards (`/store/products`, `/store/regions`, `/store/collections`, `/health`, `/app` carry no private header), which must hold before and after.
- Green with the fixes: 35 of 35.
- One test (empty and wrong-type bodies) was corrected after the first run: my first version assumed an empty urlencoded body rejects. It does not in Node 22, and the final test compares the new reader with `formData()` on three requests.

## Checks run (pinned image `merqloom-dev-workspace:local`, Node 22.23.4, `--network none`, no stack)

| Check | Result |
| --- | --- |
| `node --test scripts/mq401-1-fixes.test.mjs` | 35 of 35 |
| `node --test scripts/c6-journeys-api.test.mjs scripts/mq401-1-fixes.test.mjs` | all pass |
| storefront `tsc --noEmit` | exit 0 |
| backend `tsc --noEmit` | exit 0 |
| storefront `eslint` on the changed folders | exit 0 |
| backend `eslint src/api/middlewares.ts` | exit 0 |
| storefront `next build` | built, route table printed |
| backend `medusa build` | exit 0 (existing warnings only) |

## Limits

- The image's dependencies are older than main: Next 16.3.8 and React 19.0.5, not 16.5.3 and 19.3.1. Typecheck and build ran against them. CI and the runner build the real tree.
- Not run: the MQ-401 runner, the C6 runner, the MQ-302 demo, any stack or browser. Behaviour on a real stack, 413 at the wire, the 70 KB action status and the anonymous `/admin` 401 are the Co-Engineer's measurements.
- `scripts/medusa-logging.test.mjs` and `scripts/cart-checkout.test.mjs` could not run here: both read the untracked `apps/storefront/.env.local`, absent in the offline image. They are not regressions.
- No dependency, workflow or lockfile change.

## Rollback

Revert the PR. Headers, robots tags, one body cap and one config value; no data or schema change.
