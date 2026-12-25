# DX · Front-page design, shopper-first accounts and supplier applications

**Status:** DRAFT, revision 1. Opus is acting lead for Astra, 25 December 2026. Released by Xyrel: "yes approve merging #165, start the design phase and supplier form". Decisions are recorded in `.git/merqloom-handoffs/20261225T1200Z-DESIGN-PHASE-DECISIONS.md`. Lanes start on this record; this file merges with Xyrel's approval.

**Base:** main `7ee293c` (MQ-401-0 to MQ-401-3 accepted).

## Why

The C3 slice (`1a28863`, 23 December) replaced the landing page's stylesheet without Xyrel asking for a redesign. Three things went wrong:
- The hero became a boxed card and the sections became stacked rounded boxes.
- The content width dropped from 94rem to 82rem.
- `.platform { color-scheme: light dark }` overrides `:root[data-appearance]`, so the Light/Dark switch does nothing on `/`.

There are other problems too:
- About 30 phrases say "demo", "fictional" or "simulated".
- The store header hides Account whenever checkout is in simulation (`store/layout.tsx`).
- Merchant pages redirect to `/sign-in` without a return path.
- A signed-out shopper on an order page gets "not found".
- There is no supplier sign-up.

Xyrel wants an industrial-grade, modern product that is also a sales funnel, with one design language across the landing page, store, sign-in pages and merchant screens.

## Hard rules for every lane

- **Approval gate:** no visual change merges without Xyrel's approval of before-and-after screenshots at 320, 390, 768, 1280 and 1440, in light, dark and system.
- **No unwanted code:** build only what the product uses now. Nothing hidden, nothing future-only, no feature flags for the look. Delete code the work makes unused (for example `components/studio-menu.tsx` and `studio.module.css` if the restore does not reuse them).
- **Claims:** professional copy that never says a payment, delivery or supplier action happened when it did not.
  - No fabricated testimonials, metrics, logos or reviews. Proof comes from what Merqloom does now.
  - The page copy loses "demo", "sample", "fictional", "not yet available" and similar wording.
  - One shared test-mode notice component is shown only while `isSimulationCheckout()` is true.
- **Identities:** Auth0 shopper, Auth0 merchant applicant, operator and native Admin stay separate (CLAUDE.md, ADR-008). No email-based linking.
- **Quality checks:** keyboard use, visible focus, contrast (WCAG AA), reduced motion, no-JS where supported, 200% text, overflow at every width.
- **Skills:** read `ui-ux-pro-max`, `design-motion-principles`, `design-taste-frontend`, `commerce-conversion-strategy` and `playwright-cli` before designing. Record the actual checks run.
- **Usual rules:** disposable synthetic resources only, the shared `c5-heavy.lock`, no preview edits, no full suite on the host, never claim an unexecuted check, no Claude sign-off on commits or PRs.

## Lane DX-S · Sonnet · design brief, then the landing and start-selling pages

### Phase D0 · design brief (first deliverable, Xyrel approves before D1)

`docs/design/DX-0-BRIEF.md` plus rendered screenshots in `.git/merqloom-handoffs/dx-0-shots-*` (not committed).

- **References:** what to take from partstack.vercel.app, xyrelvaughn.com, fameconnect.onrender.com and veltrix-frontend-j2ge.onrender.com. Cover hero, story, why sections, FAQ, footer, motion and component handling, with what each reference teaches and what we will not copy. Read only public pages and send nothing about the project.
- **Palettes:** both, side by side, in light and dark.
  - (a) the previous warm palette from `studio.module.css`;
  - (b) the D6 deep teal and pale citron.
  - Both keep gradient backgrounds and subtle colourways. Xyrel picks one.
- **Tokens:** one shared set (colour, type, spacing, radius, elevation, motion) for the landing page, store, sign-in pages and merchant screens.
- **Landing structure as a funnel:**
  - hero with one primary action, then the problem and the story;
  - "Why Merqloom" with animated illustrations, then how it works in 3 steps;
  - features, then trust points from what is true now;
  - the quote offer, then the FAQ, then a final call to action;
  - the footer kept as it is, with better visibility, texture and detail.
  - No testimonials section.
- **Illustrations:** in-code animated SVG, our own, light and dark, calm under reduced motion. A storyboard for each.
- **Wording sheet:** every phrase removed or rewritten across the landing page, store, checkout, confirmation, order and sign-in pages, old and new side by side.
- **Account menu:** the shopper-first account menu, in the header on wide screens and a side panel on small screens. It holds orders, account, sign out, "Become a merchant" and "Become a supplier".
- **Start-selling pages:**
  - "How it works": the dropshipping model, where merchants run the shop, suppliers hold and ship stock, and Merqloom routes orders;
  - "Become a merchant", into the existing merchant sign-up;
  - "Become a supplier", into the supplier application below.
- **Rendered prototype:** the landing hero and one story section, in both palettes, at the five widths. A local, uncommitted token swap is enough for the second palette.

### Phase D1 · build (after Xyrel approves D0)

Reserved paths:
- `apps/storefront/src/app/page.tsx`, `platform.module.css` (rewrite allowed)
- `components/brand*`, new `components/illustrations/*`
- the new start-selling routes under `apps/storefront/src/app/` (names fixed in the brief)
- `components/studio-menu.tsx` and `studio.module.css` (delete or reuse)
- `scripts/platform-browser.js`, `docs/conversion/CLAIMS_REGISTER.md` (DX section)
- `docs/verification/DX-1-LANDING.md`

The theme switch must visibly change `/` in Light and Dark, with a test.

D2 (the store and sign-in pages restyled, plus the wording sheet applied) and D3 (merchant screens and our own Admin extensions) get their own reserved paths once D1 merges.

## Lane DX-A · Co-Engineer · shopper-first sign-in (behaviour, existing styles)

- **Reproduce:** walk through, in a disposable browser stack, what a signed-in shopper and a signed-in merchant see today. That includes the "I signed in but can't see my shop" path. Record it.
- **Shopper default:** "Sign in" and "Create account" in the header open the shopper account. Afterwards the user returns to the page they came from, else `/store`.
- **Account menu:** add `components/account-menu.tsx` and use it in `store/layout.tsx`. Sonnet places it on `/` in D1, because `page.tsx` is Sonnet's path. It shows who is signed in, orders, account, sign out, "Become a merchant" and "Become a supplier". Account is shown whatever the checkout mode.
- **Return paths:** every protected merchant page redirects to `/sign-in` with a validated same-origin return path, and returns there after sign-in. Open redirects are refused.
- **Order pages:** a signed-out shopper on `/store/account/orders/[id]` is led to sign-in and back. A signed-in shopper who is not the owner still gets a not-found.
- **Admin route:** a clear route from the merchant screens into Admin, saying that Admin uses its own account.
- **Tests and evidence:** red first; unit and browser tests; `docs/verification/DX-A-ACCOUNTS.md`. The full C6 runner on the final head.

Reserved paths:
- `apps/storefront/src/app/store/layout.tsx`
- `components/account-menu.tsx` (new)
- `store/account/**`
- `(merchant)/session.ts` and the `redirect('/sign-in')` lines in `(merchant)/**/page.tsx`
- `(merchant)/sign-in/**` (behaviour only)
- new tests and the note

Sonnet restyles the menu in D2.

## Lane DX-P · Co-Engineer, after DX-A · supplier application

The same pattern as the merchant quote request (`modules/merchant-quote`, `api/merchant/applicant/quote-request`, `scripts/merchant-quote.ts`):
- **Backend module:** a guarded `supplier-application` module and its migration.
- **Public submit route:** a same-origin, 16 KB-capped form handler. It has fields for business name, contact name, contact email, country, product categories, how they fulfil, and a message. It stores only those fields.
- **Operator command:** list, read and answer applications with a recorded status (received, contacted, accepted, declined).
- **Page:** a "Become a supplier" form with a confirmation, in existing styles, restyled by Sonnet in D2.
- **Out of scope:** no supplier login, no automatic supplier creation, no email sending, and no data beyond the fields above.

Tests (red first), migration check, disposable stack proof, `docs/verification/DX-P-SUPPLIER-APPLICATION.md`.

Reserved paths:
- `apps/backend/src/modules/supplier-application/**`
- `apps/backend/src/api/store/supplier-application/**`
- `apps/backend/src/scripts/supplier-application.ts`
- the registration lines in `medusa-config.ts` and `api/middlewares.ts`
- the new storefront route for the form
- new tests and the note

## Not in scope

Real payments, providers, email, deployment, staging, the Medusa core Admin UI beyond light theming, merging identities, and testimonials.

## Rollback

Revert each PR. None changes data outside its own new tables.
