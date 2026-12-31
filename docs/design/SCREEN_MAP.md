# Screen and route map

Milestone A input. Read from the source at `6f2ed3b`, not from a running app. No code or look change.

Paths are under `apps/storefront/src/app` unless they start with `apps/`.

## Who

| Name here | Meaning |
| --- | --- |
| Public | anyone, signed in or not |
| Guest | a shopper who is not signed in |
| Shopper | signed in through the Auth0 shopper session |
| Supplier-proof buyer | the separate test buyer who orders supplier products (`store/account/sign-in/active-supplier.ts`) |
| Applicant | signed in with a merchant account, no store assigned yet |
| Merchant | an applicant with an assigned store |
| Operator | a person with a deployment shell; there is no web screen |
| Admin | the store owner in native Medusa Admin |

One actor is active per browser: another actor's sign-in redirects to the active actor's home (`active-session.ts`: shopper `/store/account`, merchant `/onboarding`, supplier-proof buyer `/store/cart`).

## Shells

| Shell | File | Header and navigation |
| --- | --- | --- |
| Site | `components/site-frame.tsx` | Site header (How it works, Merchants, Suppliers or in-page anchors, Store, sign-in or Shop setup, Start selling), mobile menu, account menu for a shopper, footer |
| Store | `store/layout.tsx` | Utility band (Help, Support and returns, Notifications for a shopper with order history), Store brand, Merqloom, Account menu, Cart, Appearance; footer with Support and About; cart toasts |
| Merchant | `(merchant)/layout.tsx` | Brand to `/`, "Merchant console", Appearance. No other links. Pages add their own side rail (`merchant.module.css` `.rail`) |
| Preview | `(preview)/layout.tsx` | Toolbar: Edit presentation, Back to setup, Appearance, Sign out |
| Root only | `layout.tsx` | No navigation |

Account menu (`components/account-menu-panel.tsx`): Sign in, Create account (guest); Your account, Orders, Order updates, Account security, Sign out (shopper; Orders and Order updates need the order history gate); Shop setup (merchant) or Become a merchant; Become a supplier.

## Shared patterns in use

- **Cards:** account settings sections, order detail, cart and receipt "paper" panel, product cards.
- **Forms:** plain HTML posts or server actions with `store/pending-button.tsx`.
- **Disclosures:** native `<details>` menus and folds.
- **Toast:** only Add to cart (`store/add-to-cart.tsx`).
- **Tables and modal dialogs:** none in the storefront.

## Gates

Short names used below.

| Short name | Condition |
| --- | --- |
| Onboarding | `MERQLOOM_BOOTSTRAP_PROFILE=commercial`, `C2_SETUP_PROOF=yes`, `C2_PRESENTATION_PROOF=yes` (`apps/storefront/src/proxy.ts`; all flags carry the `MERQLOOM_` prefix). Off: paths under `/onboarding/` answer an empty 404 (the quote path has its own gate) |
| Publication | `C2_PUBLICATION_PROOF=yes` |
| Quote | commercial profile and `C3_QUOTE_PROOF=yes` |
| Order history | `ownershipEnabled()` (`store/account/ownership.ts`): cart transfer proof and binding settings |
| Supplier proof | `supplierProofKey()` (`store/supplier-config.ts`) |
| Simulation checkout | `isSimulationCheckout()` (`store/checkout-mode.ts`) |
| Supplier application | `SUPPLIER_APPLICATION_PROOF=yes` (`start/supplier/apply/enabled.ts`) |

## Public site

### `/` · `page.tsx`
- **For:** public. **Shell:** Site (landing navigation). **Patterns:** bands, lists, `<details>` FAQ.
- **From:** brand links, store header "Merqloom", footers.
- **To:** primary action (`components/site-content.ts` `siteAction`: create account, setup, quote, or the active actor's home), `/store`, `/start`, `/help`.

### `/roadmap` · `roadmap/page.tsx`
- Permanent redirect to `/`. Nothing links to it (intentional).

### `/help`, `/help/[topic]` · `help/[[...topic]]/page.tsx`
- **For:** public (chapters for merchants and shoppers). **Shell:** Site. **Patterns:** contents list, previous and next.
- **From:** store band, site footer, landing FAQ.
- **To:** other chapters; each chapter's action (`help/chapters.ts`: merchant sign-up, `/store`, `/store/cart`).
- Unknown chapter: 404 page with a link to `/help` (`proxy.ts`).

### `/start` · `start/page.tsx`
- **For:** public. **Shell:** Site. **To:** `/start/merchant`, `/start/supplier`. **From:** header, footer, landing.

### `/start/merchant` · `start/merchant/page.tsx`
- **For:** public. **Shell:** Site. **To:** primary action, `/start`. **From:** header, footer, `/start`, `/start/supplier`.

### `/start/supplier` · `start/supplier/page.tsx`
- **For:** public. **Shell:** Site. **From:** header, footer, `/start`, account menu.
- **To:** `/start/supplier/apply` (supplier application gate), `/start`, `/start/merchant`.
- **Gap:** with the gate off, the page has no way to apply or to be contacted.

### `/start/supplier/apply` and `/apply/action` · `start/supplier/apply/`
- **For:** public. **Gate:** supplier application (off: default not-found page). **Shell:** Site. **Patterns:** form.
- **From:** `/start/supplier` only. **To:** posts to `/apply/action`, returns with `?sent=1` or `?error=`; received view links back to `/start/supplier`.
- **Gap:** after sending there is no status page or account. The operator reads applications by script (`apps/backend/src/scripts/supplier-application.ts`).

## Merchant entry and workspace

### `/sign-in` (`?mode=create`, `?return=`) · `(access)/sign-in/page.tsx`
- **For:** public; becomes applicant. **Shell:** Site. **Patterns:** form, Google link.
- **From:** header, footer, account menu "Become a merchant", expired merchant states, protected pages.
- **To:** the return page or `/onboarding` (`(merchant)/access-form.tsx`, `actions.ts`); `/merchant-auth/google`; another actor's home.

### `/merchant-auth/google` and callback · `(merchant)/google-auth.ts` (through `proxy.ts`)
- Redirect handlers only. Success goes to `/onboarding`, failure to `/sign-in?error=`.

### `/onboarding` (`?edit=1`) · `(merchant)/onboarding/page.tsx`
- **For:** applicant and merchant. **Gate:** signed in (else `/sign-in`).
- **Shell:** Merchant, with a rail: Overview or Shop setup, Sign out. **Patterns:** next-step card, check list, shop name form, quote card.
- **From:** header "Shop setup", account menu, sign-in, rails' "Back to setup".
- **To:** `?edit=1`; publish review and presentation editor (rows in `setup-panel.tsx`, only when those gates are on); quote (quote card).
- **Gaps:** the rail has one destination; no link to the preview, versions, Help or the store. Products, prices and stock are described as operator work and there is no link to Admin (`product-guide.tsx`). An applicant who is waiting can only refresh or sign out.

### `/onboarding/presentation` · `(merchant)/onboarding/presentation/page.tsx`
- **For:** merchant. **Gate:** onboarding, signed in. **Shell:** Merchant; rail: Back to setup, Sign out. **Patterns:** form.
- **From:** setup panel row, preview toolbar. **To:** `/onboarding/preview`, `/onboarding`.

### `/onboarding/preview` · `(preview)/onboarding/preview/page.tsx`
- **For:** merchant. **Gate:** onboarding, signed in. **Shell:** Preview. **Patterns:** product cards, notices.
- **From:** presentation page, publish review. **To:** presentation, setup, publish review (publication gate).
- **Gap:** not linked from `/onboarding`.

### `/onboarding/publish` · `(merchant)/onboarding/publish/page.tsx`
- **For:** merchant. **Gate:** onboarding and publication. **Shell:** Merchant; rail: Back to setup, Sign out. **Patterns:** review and confirm form.
- **From:** setup panel row, preview notice, version pages. **To:** preview, versions (when history exists), setup.

### `/onboarding/publish/versions` · `publish/versions/page.tsx`
- Same gate and shell. **From:** publish review only. **To:** version detail, publishing, setup. **Patterns:** list (`version-list.tsx`).

### `/onboarding/publish/versions/[number]` · `publish/versions/[number]/page.tsx`
- Same gate and shell. **From:** versions list. **To:** versions, publishing; restore form (`version-detail.tsx`).

### `/onboarding/quote` · `(merchant)/onboarding/quote/page.tsx`
- **For:** applicant and merchant. **Gate:** quote (off: 404). **Shell:** Merchant; rail: Back to setup, Sign out. **Patterns:** form, `<details>` withdraw.
- **From:** primary action on public pages (signed in), quote card on `/onboarding`. **To:** `/onboarding`.
- **Note:** the expired views here and in publishing link to plain `/sign-in`, so the return page is lost (`quote-status.tsx`, `publish-review.tsx`).

## Store

### `/store` · `store/page.tsx`
- **For:** public. **Shell:** Store. **Patterns:** product cards, filter form, saved-items filter, pagination, toast.
- **From:** site header and footer, store brand, many recovery states. **To:** product pages.
- **Note:** saved items have no page of their own; they are a filter here.

### `/store/[handle]` · `store/[handle]/page.tsx`
- **For:** public; supplier-proof products need that sign-in to order. **Patterns:** add-to-cart form, toast.
- **From:** catalog, toasts. **To:** catalog, collection, other finishes, `/store/account/sign-in` ("Sign in to order").
- Unknown product: 404 with a link to `/store` (`proxy.ts`, `store/[handle]/not-found.tsx`).

### `/store/support` · `store/support/page.tsx`
- **For:** public. **From:** band, store footer. **To:** `/store`.
- **Gap:** it has no contact or returns content to show.

### `/store/cart` and `/store/cart/action` · `store/cart/`
- **For:** guest, shopper, supplier-proof buyer. **Patterns:** line items, quantity forms, summary card, recovery panels.
- **From:** header, footer, product toast.
- **To:** guest: sign-in then `/store/cart/review` (or `/store/checkout` in simulation). Shopper: `/store/cart/review`. Cart problems: saved cart, confirmation, checkout, `/store/account/sign-in`.

### `/store/cart/review` · `store/cart/review/page.tsx`
- **For:** shopper (guest sees a message and a link to the cart). **From:** cart, sign-in return. **To:** cart (edit), saved cart.
- **Note:** the account flow ends here; there is no next step (commercial checkout is Milestone C).

### `/store/checkout` and `/store/checkout/action` · `store/checkout/`
- **For:** guest or supplier-proof buyer in simulation only; otherwise redirects to review or to sign-in (`store/account/review-path.ts`).
- **Patterns:** address form, order summary, confirm form. **From:** cart, confirmation. **To:** cart, confirmation, saved cart.

### `/store/confirmation` · `store/confirmation/page.tsx`
- **For:** the browser session that completed an order. **From:** checkout, cart "Order placed".
- **To:** order status, "Start a new cart", sign-in.

## Shopper account

All use the Store shell. There is no navigation shared by these pages.

### `/store/account` · `store/account/page.tsx`
- **For:** guest (sign-in card) and shopper (settings). **Patterns:** cards with in-page anchors, profile form.
- **From:** account menu, mobile site menu, saved-cart redirect.
- **To:** auth login and sign-up; `#personal-details`, `#delivery-address`, `#security`, `#orders`; saved addresses (when the address book answers); order history; sign out; provider account pages.
- **Gap:** no link to Order updates, the Account security page or the saved cart.

### `/store/account/addresses` and `/action` · `store/account/addresses/`
- **For:** shopper. **Gate:** order history gate and address book. **Patterns:** address cards, add, edit, delete-confirm views by query.
- **From:** `/store/account` only. **To:** `/store/account`.
- **Gap:** not in the account menu.

### `/store/account/security` · `store/account/security/page.tsx`
- **For:** shopper. **From:** account menu only. **To:** sign out, `/store/account`.
- **Note:** `/store/account` has its own `#security` section as well, so there are two security places.

### `/store/account/orders` · `store/account/orders/page.tsx`
- **For:** shopper. **Gate:** order history. **Patterns:** order list, group filter, pagination.
- **From:** account menu, account page, order detail. **To:** order detail, `/store`.
- **Gap:** no link back to `/store/account`.

### `/store/account/orders/[id]` · `store/account/orders/[id]/page.tsx`
- **For:** shopper or supplier-proof buyer. **Gate:** either gate. **Patterns:** detail cards, or a status card.
- **From:** order history, order updates, confirmation. **To:** history (shopper) or store, refresh, tracking link, sign-in.

### `/store/account/notifications` · `store/account/notifications/page.tsx`
- **For:** shopper. **Gate:** order history. **From:** utility band, account menu. **To:** order detail, `/store`.
- **Gap:** no link back to `/store/account`.

### `/store/account/saved-cart` · `store/account/saved-cart.tsx`
- **For:** shopper with a cart tied to the account; guests are redirected to `/store/account`.
- **From:** cart, review and checkout states; `cart-lookup`. **To:** back to cart, edit cart, sign out.
- **Gap:** reachable only from a cart state; no menu or account link.

### `/store/account/recovery` · `store/account/recovery/page.tsx`
- **For:** a shopper on a loopback alias address. **From:** proxy redirect only (intentional). **To:** sign in at the configured address, return to cart. Otherwise redirects to `/store/account`.

### `/store/account/sign-in` and `/action` · `store/account/sign-in/`
- **For:** supplier-proof buyer. **Gate:** supplier proof (off: not-found). **Patterns:** form.
- **From:** "Sign in to order", and 401 states in cart, checkout, confirmation, order detail. **To:** the `next` page, `/store`.
- **Gap:** not in any menu (by design of the proof).

## Handlers with no screen

| Route | File | Use |
| --- | --- | --- |
| `/store/account/auth/login`, `callback`, `logout` | `proxy.ts`, `store/account/auth0.ts` | shopper sign-in |
| `/store/account/profile/action` | `store/account/profile/action/route.ts` | save details |
| `/store/account/saved` | `store/account/saved/route.ts` | saved items list |
| `/store/account/cart-lookup` | `store/account/cart-lookup/route.ts` | retry the saved cart |
| `/shopper-redirect` | `shopper-redirect/route.ts` | one-use move from an alias address |

## Admin (native Medusa Admin, `apps/backend/src/admin`)

### `/app/suppliers` · `routes/suppliers/page.tsx`
- **For:** the configured store owner (`apps/backend/src/api/admin/supplier/access.ts`; others get a refusal message).
- **Shell:** Medusa Admin, with a "Suppliers" sidebar entry (`defineRouteConfig`).
- **Sections:** stock freshness with CSV import, supplier orders, supplier requests with retry, import history, exceptions, product mappings. **Patterns:** panels, lists, forms, pagination.
- **To:** native order page, mapping detail.

### `/app/suppliers/mappings/[id]` · `routes/suppliers/mappings/[id]/page.tsx`
- **From:** mapping list, exceptions, draft form. **To:** Suppliers, native product variant.

The payment-proof admin endpoints (`apps/backend/src/api/admin/payment-proof/`) have no screen.

## Operator

No web screen. Deployment-shell scripts in `apps/backend/src/scripts/`: `merchant-activation.ts` (assign or revoke a store), `merchant-quote.ts` (list, show, mark, close), `supplier-application.ts` (list, show, contacted, accept, decline).

## Navigation gaps

1. **Account pages have no shared navigation.** Orders and Order updates cannot return to the account. The account page links neither Order updates nor Account security. Saved addresses is only on the account page, saved cart only in cart states.
2. **Merchant console is closed off.** Its header goes only to `/`. No Help or store link, and the rail changes from page to page.
3. **Preview and versions are deep.** Preview is reached through the presentation editor or publish review; versions only through publish review.
4. **No path from the merchant workspace to Admin**, where the copy says products are managed.
5. **Supplier has no signed-in side.** A public page and an application form only.
6. **Blank 404.** With the onboarding, publication or quote gate off, the proxy answers with an empty body.
7. **Default not-found pages.** Only `store/[handle]` has its own `not-found.tsx`. There is no `error.tsx` or `loading.tsx` anywhere.

## What a sidebar would have to hold

Only what exists today. "No screen" marks roadmap items (Milestone D) with no route.

### Merchant

| Entry | Route today | Shown when |
| --- | --- | --- |
| Overview | `/onboarding` | signed in |
| Shop name | `/onboarding?edit=1` | assigned |
| Presentation | `/onboarding/presentation` | assigned, name saved |
| Preview | `/onboarding/preview` | assigned, name saved |
| Publishing | `/onboarding/publish` | publication gate |
| Versions | `/onboarding/publish/versions` | history exists |
| Quote | `/onboarding/quote` | quote gate |
| Help | `/help` (site shell) | always |
| Sign out | server action | signed in |
| Analytics, products, inventory, orders, support | no screen | |

An applicant without an assignment has only Overview, Quote, Help and Sign out.

### Supplier

| Entry | Route today |
| --- | --- |
| Application | `/start/supplier/apply` (public form, not a workspace) |
| Sign-in, application status, stock, orders, fulfilment | no screen and no supplier account |

A supplier sidebar has nothing to hold until a supplier identity exists. That is a decision and backend work, not a layout.

### Admin

| Entry | Route today |
| --- | --- |
| Orders, products, inventory, customers, settings | native Medusa Admin, with its own sidebar |
| Suppliers | `/app/suppliers` (already in that sidebar) |
| Exceptions, mappings, imports, supplier requests | sections inside Suppliers; only mapping detail has its own route |
| Merchant applications, quote requests, supplier applications | no screen (scripts) |
| Support and disputes | no screen |

Admin already has a sidebar from Medusa. The open choice is which new screens go into it, not whether to build another.
