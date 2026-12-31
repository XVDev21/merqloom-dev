# Design system foundation

The [public experience brief](PUBLIC_EXPERIENCE.md) defines the current public content policy. [Product-led Commerce](UX-002_PRODUCT_LED_COMMERCE.md) is the owner-approved visual and interaction standard. The foundation below records the accepted M0/M1 decisions and the original tokens.

M0 applies the foundation tokens and text hierarchy to the entry page and catalog. The full M1 design direction below remains provisional.

## Subject and argument

Merqloom-specific inventory: Studio/Store/Console separation; one fictional order observed from shopping to operations; two fulfillment paths; December 7 demo target; native Admin; transparent simulated payments; visible supplier failures; deliberately bounded MVP; Ink/Ivory/Teal/Gold identity; original desk/lifestyle fixtures. No photography or real application screenshot exists yet.

Idea: on this page, Merqloom's single fictional order and two fulfillment paths become the persistent product view beside a readable explanation. One live thing: choose direct or mock supplier to inspect the documented demonstration steps. It must identify planned versus functioning stages, work by keyboard and render both sequences without JavaScript. It is an explanatory interaction, not a fake order-status dashboard.

Argument order: what Merqloom is and its development status; shopper questions; catalog clarity; native operations; direct/supplier differences; intended automation and failure visibility; complete demonstration journey; transparent purchasing; bounded extension architecture; current roadmap; complete FAQ; real next action. Proof comes from approved architecture initially, then actual fixtures and test evidence. Full copy remains in content; no section may imply completed capability without a claim record.

## Direction and pending work

Three dealt options: pinned-poster, page-is-the-object, split-stage. Selected split-stage because a persistent fictional order can connect shopper decisions to operational context without requiring a portfolio of nonexistent photographs. Seed 235165797. No redraws performed.

Retain a balanced desktop split and a readable mobile stack. Generated hero stripe/room-photo and farm-photo suggestions do not match available product assets; these are NOT approved implementation choices. Resolve the hero slot with a documented redraw before UI implementation. The direction remains provisional. At least one full-width moment must break repetition. Do not import unrelated farm photographs into this product demo.

Proposed fonts from the draw: Imbue display and Albert Sans body. Verify font licensing and self-host permitted files before use; use appropriate serif/system-sans fallbacks in the interim. Do not add a third family or invisible remote-font dependency.

## Color roles

Ink #172831 on Ivory #F6F5F0: 13.897:1, normal text passes 4.5:1.
Original Teal #087F73 on Ivory: 4.481:1, normal text fails. Do not round this up to a pass.
Adjusted action Teal #087B70 on Ivory: 4.718:1, normal text passes.
Ink on Gold #D9AA60: 7.129:1, normal text passes.
Gold on Ivory: 1.949:1, fails even large-text contrast.
Ink on original Teal: 3.102:1, insufficient for normal text.

Use Ivory ground, Ink text, adjusted Teal actions and restrained Gold fills with Ink text. Gold is not body text or the sole focus/semantic indicator on Ivory. Actual component opacity, hover, disabled, focus and error states still require rendered contrast testing. Ratios do not certify accessibility.

## Geometry and content

Equal outer margins at every width; mobile 16 to 24 px, desktop 24 to 32 px. Body text at least 16 px with readable line length. Two typefaces and no more than five type sizes. Short section headings, one h1, visible development disclosure in normal text. Preserve the approved long positioning statement as supporting copy if it cannot fit a readable two-line heading; Astra approves final short headline during M1.

Real buttons and links with labels, visible focus, semantic headings, alt text, errors and loading/empty states. No ornamental cards, fake dashboards, gradients, floating pill navigation or decorative badges. Native Admin follows application rules rather than marketing-page rules.

## Motion

Store polish favors Jakub with Emil restraint; Console prioritizes Emil. Feedback may use transform/opacity over approximately 120 to 220 ms when justified. Keyboard-initiated/high-frequency actions update instantly. Reduced motion keeps all content and state changes. No scroll hijacking, mandatory autoplay, parallax, hiding copy until animation or arbitrary motion quotas. Optional illustrative transitions must explain a change of fulfillment path.

## Acceptance evidence

Inspect production UI at 360, 390, 768, 1280 and 1440 px, keyboard and reduced motion. Run taste lint/inspect and inspect every final screenshot; record actual critique and unresolved failures. Use native Admin screenshots only after access works, clearly identified as demo. Record all asset provenance. M0 catalog screenshots are under docs/verification/screens. The full M1 visual critique is pending.

## MQ-101 implementation for review

The split-stage direction keeps the sample products alongside the opening explanation. On this page, the desk tray and organizer pouch become an illustrated guide to the two fulfillment paths. Visitors can open either sequence using native disclosures, including when JavaScript is disabled. The Ink field introduces Store and operations side by side. The warmer journey section gives the demo sequence a separate backdrop.

The hero slot was redrawn from “Striped card beside the room” to “Inset photograph, crossing wordmark” on seed 235165797. The page adapts the inset composition to an original CSS illustration labeled as fictional demo fixtures. Photography and overlaid text were excluded because no verified product photographs exist and the approved geometry requires readable text. The illustration derives from the two seeded desk-accessory concepts. It adds no downloaded images, fonts or other third-party assets. Georgia and the system sans are local fallbacks.

## Astra decision · November 22

Astra approved the two-line “Commerce, connected” headline and original labeled fixture illustrations for Studio. The adjacent copy explains the merchant benefit, and the two illustrated products map directly to the disclosed fulfillment paths. The image-count and still-page findings are accepted for this surface. The Ivory palette, absence of footage and shorter tablet text lines preserve legibility. At 360 px the three-row navigation pushes the art down, but the development notice and catalog action remain usable. Review Store imagery separately under MQ-102.

## Notifications (toasts) · Xyrel, 31 December 2026
The store's toasts confirm an action without moving the shopper, as the add-to-cart message does. They follow these rules on every page.

- **Timing.** A toast closes by itself after 4 seconds. When another toast arrives while it is showing, each toast already showing gets 10 more seconds. Pointer hover or keyboard focus anywhere on the toasts pauses every timer, and leaving resumes them from the time that was left; a hidden page pauses them too. Every toast that only informs follows these timers, including problem notices (not added, couldn't confirm), because each one names the cart as the next step and its message is also read out. Only a toast that asks the shopper to decide something would wait to be closed; the store has none today.
- **Stack.** Toasts are kept newest first. Collapsed, the newest shows in full and up to two older ones peek behind it, with a count of the rest. Clicking or tapping the stack, or pressing Enter on its toggle, opens the full list in descending order (newest at the top), each with its own close. Escape, or clicking outside, collapses it. Every toast stays reachable: the open list scrolls inside the screen when it is taller than the space.
- **Place.** Tablet and desktop (768 px and wider): top right, just below the store header, never covering Cart or Account. Phones (under 768 px): bottom, full width inside the margins and safe areas.
- **Words and access.** One sentence each, with one link to the next step, and a close button (44 px). Each new message is also read out once through the page's single status region. The toasts never take focus.
- **Motion.** A short slide and fade in, and the stack opening and closing, run only without reduced motion. With reduced motion, toasts appear and move with no animation.
- **No script.** Without JavaScript there are no toasts: the form posts natively and the cart page shows the result.

## Shared patterns inventory · 31 December 2026

Read from the code at `95c7585`. Paths are under `apps/storefront/src/app/`. This records what exists; it was not rendered again. Anything under **Proposal** is not approved and needs Xyrel's screenshot approval under the design lock. Where the older sections above describe other colours or fonts (Ink/Ivory/Teal, Imbue, Albert Sans), the code now uses palette B and Manrope.

### Foundations

- **Tokens** (`globals.css`): space `--space-1`…`--space-9` (.25 to 7rem); radius `--radius-s` 8px, `-m` 14px, `-l` 24px, `-pill`; type `--step-0`…`--step-4`; `--gutter`, `--measure`; motion `--motion-quick` 130ms, `--motion-base` and `--motion-panel` 230ms.
- **Colour and depth** (`components/palette.module.css`, scope `.site`): `--canvas`, `--surface`, `--wash-1/2`, `--ink`, `--muted`, `--line`, `--edge`, `--action`, `--on-action`, `--danger`, `--alert-surface`; `--elevation-1` (at rest), `-2` (hover), `-pressed`; no shadows in forced colours.
- **Focus**: `--focus-width` 3px, `--focus-color`, offset `--focus-offset` 4px (3px is used in many modules, 1px in the account menu).
- **Common rules**: targets at least 44px (buttons 46px); 320px and 200% text without sideways scroll or words split mid-token; movement only inside `prefers-reduced-motion: no-preference`; every change is a native form post or link that works without script.
- **Gaps**: the tokens are used unevenly (many literal rem values); `components/shop-palette.module.css` (`.sage`) and the old names in `globals.css` still await the DX-3 retirement noted in the palette file.

### Cards and panels

| Where | Shape |
| --- | --- |
| `store/transaction.module.css` `.paper` | radius l, `--surface`, elevation 1, padding clamp(20px,3vw,40px) |
| `store/account/settings-panel.module.css` `.card` | same family |
| `store/store.module.css` `.productCard` | lifts to elevation 2 on fine-pointer hover |
| `(merchant)/merchant.module.css` `.panel` | console panel |
| `(merchant)/entry.module.css` `.panel` | sign-in card, max 34rem, `--surface` |
| `(merchant)/onboarding/setup-panel.module.css` `.row` | radius m on `--canvas`, no border |

Rules: a card is a tonal surface, not an outline; one heading; elevation 2 only as hover feedback on something clickable.
Gaps: no shared card; padding and the class name differ per module. **Proposal:** one shared card class with these values, adopted without changing how any page looks.

### Tables and lists

No `<table>` exists. Lists: cart and review lines (`.cartLines` in `store/transaction.module.css`, divided by a 1px `--line`), receipt lines (`store/receipt-lines.tsx`, `.receiptLines`), order history rows (`store/account/orders/orders.module.css`, one link per row), product grid (`.grid` in `store/store.module.css`), setup checks (`.list`/`.row` in `setup-panel.module.css`), published versions (`publish-review.module.css` `.versions`, stacks under 30rem), totals as `<dl>` (`.totals`, tabular numbers).
Rules: real `ul`/`ol`/`dl`; numbers tabular; rows wrap or stack on a phone.
Gaps: `globals.css` styles every `li` with a top rule and padding, so each list resets it (this caused a toast defect); no table pattern for merchant or supplier dashboards. **Proposal:** a responsive table (rows become labelled blocks on phones) before Milestone D.

### Forms

- **Where:** shopper profile (`store/account/settings-panel.tsx`), checkout (`store/checkout/checkout-form.tsx`), cart edits (`store/cart/page.tsx`, `store/account/cart-edit-panel.tsx`), entry (`(merchant)/entry-switch.tsx`), shop name, presentation and quote (`(merchant)/onboarding/name-form.tsx`, `presentation/presentation-form.tsx`, `quote/quote-form.tsx`), supplier application (`start/supplier/apply/application-form.tsx`).
- **Fields:** visible label above; `--edge` border; refused field has `aria-invalid`, a `--danger` border and a message tied by `aria-describedby`.
- **Error summary:** quote form (linked list, takes focus) and checkout (`.error` block).
- **Success:** `role="status"` text beside the form, or a focused notice (settings).
- **Save:** `store/pending-button.tsx` swaps the label while waiting, disables the button and restores it on a back/forward return. Forms using `useActionState` keep typed values.
- **Gaps:** `.field` is written four times with different radius (s or m), background (`--surface` or `--canvas`) and padding; danger border is 1px in the merchant forms and 2px in the shopper and supplier forms; not every form moves focus to the first problem. **Proposal:** one field and one error-summary component; choosing the single border and background is a visible change.

### Dialogs and disclosures

No modal dialog exists. All are native `<details>`: header menus (`components/account-menu-panel.tsx`, `components/site-menu.tsx`, `components/appearance.tsx`, one group named `header-utilities`, Escape closes, full width under 850px), FAQ (`page.tsx`, styles in `platform.module.css`), completed setup checks (`setup-panel.tsx`), withdraw quote (`quote/quote-status.tsx`), mobile product filters (`store/page.tsx`). The toast stack (`store/add-to-cart.tsx`) is covered under Notifications.
Rules: works without script; summary at least 44px; marker replaced by a visible sign that shows open or closed.
Gaps: three different open/closed signs (chevron, +/−, rotated corner); no confirm pattern for destructive actions beyond the withdraw disclosure. **Proposal:** a no-script confirm step (disclosure or separate page) for delete actions such as addresses.

### Page layouts

| Area | Frame |
| --- | --- |
| Landing, start selling, help, merchant sign-in | `components/site-frame.tsx` (`#site-content`) |
| Store and buyer account | `store/layout.tsx`: skip link, utilities, header rail, `#store-content`, toasts |
| Merchant console and onboarding | `(merchant)/layout.tsx`: quiet header, Appearance; step rail `.railItem` |
| Private preview | `(preview)/layout.tsx`: toolbar |
| Supplier | only the public `start/supplier` and `start/supplier/apply` pages |

Page shapes: two columns that become one under 760px (`.columns`), auto-fit cards at 20rem (`.cards`, account panel), help's three columns (two under 1000px, one under 700px).
Gaps: no shared buyer-account navigation across account, orders and saved cart; no signed-in supplier or platform-admin frame; a skip link was confirmed only in the store layout and was not checked elsewhere. **Proposal:** an account section navigation (Milestone B) and a dashboard frame with sidebar (Milestones A and D).

### Notices and alerts

- `role="alert"` for failures and refusals, `role="status"` for information and success.
- Styles: `--alert-surface` with `--danger` (merchant entry, quote, presentation, publish); `--wash-1` notice (quote, catalog price notice); 2px outlined box (supplier application); 1px outlined box (account settings); `.error`/`.notice` in `store/store.module.css` for cart and checkout.
- Toasts: see "Notifications (toasts)" above.
- Recovery panels: `.message` in `store/store.module.css` (title, one sentence, one next action).
Rules: say what happened, whether anything changed, and the next step; a failed read is never shown as empty.
Gaps: at least four notice looks for the same two meanings; some messages carry no next step. **Proposal:** one notice component with information, success and problem variants; this changes the look of some pages.

### Suggested order
1. Field and error summary. 2. Notice. 3. Card. 4. Account section navigation. 5. Table and dashboard frame.
