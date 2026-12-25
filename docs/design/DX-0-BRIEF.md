# DX-0 · Design brief: one design language, a landing page that sells

**Status:** DRAFT for Xyrel's approval. Nothing here is built; D1 does not start until Xyrel approves this brief and the prototype shots.
**Author:** Sonnet (lane DX-S, phase D0). **Contract:** [DX-0-DESIGN-AND-ACCOUNTS.md](../handoffs/DX-0-DESIGN-AND-ACCOUNTS.md). **Base:** main `7ee293c`.
**Evidence (not committed):** `.git/merqloom-handoffs/dx-0-shots-r1/`. File names used below are relative to that folder.

## 1. What Xyrel needs to decide

| # | Decision | My recommendation |
| --- | --- | --- |
| Q1 | **Palette.** A is the previous warm studio palette. B is the D6 deep teal and pale citron. Section 4 shows both, light and dark, side by side (`palettes-board.png`) and rendered (`sheet-*.png`). | **B.** It is the more distinctive of the two, it carries a gradient hero that reads as a product, and its contrast is higher everywhere (section 4.3). A stays a good fit for the Store, where it can live as a colourway of the same tokens (section 5.3). |
| Q2 | **The quote offer.** `approvedOffer` in `offer.ts` is `null`, so there are no approved terms or prices. The landing page shows the quote section only when terms exist. | Keep that rule. With no approved offer the primary action is "Start your shop" (merchant account). No price, inclusion or reply window is invented. |
| Q3 | **Three claims need your confirmation** before they go on the page as plain statements (section 8, rows marked "confirm"). They describe the model, and I could verify the pieces, but not that production orders already flow supplier-side. | Confirm each one, or tell me to soften it. |
| Q4 | **Checkout wording when the store is not in test mode.** Today the cart says "Checkout from your account is not available yet." | Say only what is true: "This cart is saved to your account." Do not mention checkout until it exists. |
| Q5 | **Delete the disabled "Continue with Apple / Google … Unavailable" buttons** (merchant sign-in and the shopper account page). They are future-only UI. | Delete (owners: the Co-Engineer for `store/account/**` and `(merchant)/sign-in/**`, me in D2/D3 for styling). |
| Q6 | **Routes for the start-selling pages:** `/start` (how it works), `/start/merchant`, `/start/supplier`. The supplier form route belongs to DX-P; I assume `/start/supplier/apply`. | Approve the three names. Opus to confirm the form route with the Co-Engineer. |
| Q7 | **D1 needs two more reserved paths:** the token block in `globals.css`, and the test `scripts/merchant-quote-panel.test.mjs`, whose landing-page cases (26 lines mention the platform page) assert the current copy and structure. | Add both to my D1 reservation. |

## 2. What went wrong, and the rules that follow

C3 changed the landing look without being asked: boxed hero and sections, width cut from 94rem to 82rem, and `.platform { color-scheme: light dark }` which beats `:root[data-appearance]`, so the Light/Dark switch does nothing on `/`.

| Rule for every surface | Why |
| --- | --- |
| Full-width bands, not boxed cards. Content width **94rem** (the studio width). | The boxed look and the 82rem cut were the complaints. |
| `color-scheme` is set **only** on `:root` (by `data-appearance`). Components use `light-dark()` and never set `color-scheme`. | This is the root cause of the dead switch. The prototype proves the pattern: Light, Dark and System all work (section 10). |
| One token set. A palette is a swap of colour values only. Type, space, radius, motion and structure do not change with the palette. | One design language across landing, store, sign-in and merchant screens. |
| Gradients stay, as soft washes and one hero gradient. Never in text, never on buttons. | Xyrel asked to keep gradient backgrounds and subtle colourways. |

## 3. References: what we take and what we do not

Public pages only, read in a throwaway headless browser, 1440 and 390 wide. Nothing about this project was sent. Screenshots: `refs/`.

| Reference | What it teaches | What we take | What we do not copy |
| --- | --- | --- | --- |
| **partstack.vercel.app** (`partstack-1440-full.png`) | The simplest funnel in the set: nav, one gradient hero with image and two actions, a four-up "why", one gated block, a dark closing band with one action, a four-column footer. | A full-bleed **diagonal gradient hero** with a clear primary and secondary action. A dark closing band that repeats the one action. Footer in four short columns. | The four icon cards ("Fast Shipping", "Easy Returns"): icon-topped cards are the generic pattern. The claim "thousands of builders". The member-only "Exclusive content" block. |
| **xyrelvaughn.com** (`xv-*.png`) | The strongest reference. Very large, tightly tracked display type (Inter 750, -0.065em at 55px on a phone), calm sections that alternate light and dark, faint radial colour blobs and a fine grid on the ground, rounded surfaces, a section nav with an active underline, a theme toggle, a back-to-top button, a FAQ with generous rows and a plus sign. Hero actions: one filled, one outlined, one text link. 7 running animations on load, all subtle. | The **type scale and tracking**, the **radial colour wash behind sections**, **alternating light and dark bands**, the FAQ layout (question column left, answers right), the theme toggle in the header, the three-level action set. | Monospace eyebrow labels, index numbers on rows and floating "API/DATA/FLOW" chips: they read as decoration and the house style bans them. The gradient-filled headline words. The résumé-style card stack. |
| **fameconnect.onrender.com** (`fameconnect-seg*.png`) | A trade-event funnel: full-bleed photo hero with a dark scrim, one yellow action, a four-up "why visit", category photo tiles with large labels, a carousel, testimonials, a photographic closing band, a dark footer. | **Photography as the hero ground** when we have honest photos; strong scrim for legibility; large category labels over images; the photographic closing band. | The carousels (slow, two arrows, hidden content). The testimonial block and "Joining 500+ buyers": we have no such proof. Serif headings that clash with the body face. |
| **veltrix-frontend-j2ge.onrender.com** (`veltrix-seg*.png`) | A product-led dark page: a centred headline, a framed product window under it, a "the problem" strip, alternating text and picture rows, a stat row, a try-it block. | The **problem section** that comes right after the hero (our story section). The **framed product window** idea for real interface crops of our merchant setup and order status. Alternating text and picture rows. | The stat row (50M+, 99.99%, <50 ms) and the testimonials: invented proof. The red-dot window chrome. "Demo" blocks. |

Cross-cutting lessons, used in section 5 and 6: one headline, one idea per section; large type does the work; colour blocks change the field, not boxes; motion is ambient and slow; every reference that looked "premium" had **at most two moving things in view**.

## 4. Palettes

Both palettes keep the same structure. Gradients are soft radial washes on the ground and, in B, one hero gradient. Hex values below are the values in the prototype and render in `palettes-board.png`.

### 4.1 Palette A · warm studio (from `studio.module.css`)

| Role | Light | Dark |
| --- | --- | --- |
| canvas | `#f8f7f3` | `#1a1b1b` |
| surface | `#fffef7` | `#2e302c` |
| wash 1 (clay) | `#eed6c5` | `#372a25` |
| wash 2 (sage) | `#d9e3d6` | `#2c382f` |
| ink | `#212322` | `#f4f3eb` |
| muted | `#555953` | `#c4c6bb` |
| line (decoration) | `#cccec5` | `#4e514c` |
| edge (controls) | `#84887c` (new) | `#777b71` (new) |
| accent | `#ac391f` | `#ff9e7b` |
| action fill | ink | ink |

Hero ground: clay wash top left, sage wash bottom right, on the canvas. Story ground: a surface-to-canvas fade with a sage wash. Mood: paper, calm, editorial.

### 4.2 Palette B · deep teal and pale citron (D6)

| Role | Light | Dark |
| --- | --- | --- |
| canvas | `#fbfaf5` | `#0d1917` |
| surface | `#eef1e1` | `#142623` |
| wash 1 (moss) | `#e1e9cd` | `#1f3a35` |
| wash 2 (mist) | `#d7ebe3` | `#17332e` |
| ink | `#14221f` | `#eef4e6` |
| muted | `#455652` | `#b9c8c0` |
| line (decoration) | `#c9d3c2` | `#2a4640` |
| edge (controls) | `#6d7d75` | `#7c978d` |
| accent | `#0f4d46` | `#dcf29a` |
| action fill | `#0f4d46` | `#dcf29a` |
| hero gradient | `#0b3a35 → #0f4d46 → #1b6a5c` at 135°, plus a citron glow at 86% 12% | `#07211d → #0d3a35 → #14544c`, same glow |
| hero ink / muted / action | `#f4faea` / `#d3e4dc` / citron `#dcf29a` on `#14221f` | same |

Story ground: a moss wash top right and a mist wash bottom left on the canvas. Mood: deep, product-grade, with one bright action colour.

### 4.3 Contrast, measured (WCAG ratios, computed from the hex values)

| Pair | A light | A dark | B light | B dark |
| --- | --- | --- | --- | --- |
| ink on canvas | 14.75 | 15.51 | 15.72 | 16.02 |
| muted on canvas | 6.66 | 9.98 | 7.43 | 10.34 |
| muted on surface | 7.06 | 7.71 | 6.76 | 9.08 |
| accent text on canvas | 5.83 | 8.57 | 9.26 | 14.73 |
| button text on action fill | 14.75 | 15.51 | 9.08 | 13.46 |
| control edge on canvas (needs 3:1) | 3.38 | 3.99 | 4.15 | 5.71 |
| decorative line on canvas | 1.48 | 2.14 | 1.48 | 1.75 |
| accent on wash 1 (text) | **4.48** | 6.86 | 7.71 | 10.04 |

Findings that change the build:

- **A, accent on wash 1 is 4.48:1**, just under AA for body text. Fix: darken A's light accent to `#a2351c` (4.92 on the wash, 6.4 on the canvas), or never set accent text on the clay wash.
- **Decorative lines fail 3:1 in both palettes** (A 1.48 and 2.14, B 1.48 and 1.75). That is fine for dividers, but form controls and the focus ring need the separate `edge` token (3.38 to 5.71), which I added to both palettes.
- **B's hero text on the gradient:** hero ink is 6.04:1 or better at the lightest stop, but **hero muted text falls to 4.19:1 at `#1f7566`**. The gradient must stop at `#1b6a5c` (muted 4.87:1), as the prototype does.
- **The inspector flags the cream ground** (`#fbfaf5`, B; `#f8f7f3`, A) as "yellow-cream". It is Xyrel's D6 canvas, so I kept it. If Xyrel prefers, a low-chroma bone such as `#f6f8f3` passes the same contrast table.

## 5. Shared tokens

### 5.1 The set (names are final; D1 puts them in one block in `globals.css`)

| Group | Tokens |
| --- | --- |
| Colour roles | `--canvas --surface --wash-1 --wash-2 --ink --muted --line --edge --accent --action --on-action` and the gradient tokens `--canvas-wash --hero-bg --story-bg` with `--hero-ink --hero-muted --hero-action --hero-on-action` |
| Illustration | `--il-stroke --il-soft --il-token --il-token-ink --il-glow`, set per container so a drawing works on a dark hero and a light section |
| Type | Manrope (already in `public/brand`). Scale: `--step-0` 1rem, `--step-1` 1.125rem, `--step-2` clamp(1.25rem, 1.7vw, 1.6rem), `--step-3` clamp(2rem, 3.6vw, 3.6rem), `--step-4` clamp(2.6rem, 6.2vw, 6.2rem). Display weight 700, tracking -0.05em, leading 0.98 to 1.04. Body 16 to 18px, 1.6. The wordmark keeps Georgia (the brand). |
| Space | 4px unit: `--space-1..9` = .25, .5, .75, 1, 1.5, 2, 3, 4.5, 7 rem |
| Radius | `--radius-s` 8px, `--radius-m` 14px, `--radius-l` 24px, `--radius-pill` 999px. Actions are pills; surfaces are 14 or 24; no card nesting |
| Elevation | Tone steps first (surface over canvas). Shadow only on what floats (menus, dialogs): `0 6px 22px #10101826`. No shadow at rest |
| Motion | `--motion-quick` 130ms, `--motion-base` 230ms, `--ease` cubic-bezier(.2,.75,.25,1) |
| Frame | `--measure` 94rem, `--gutter` clamp(1.2rem, 5vw, 6rem) |
| Focus | `--focus` 3px, colour `--accent` (citron on the teal hero) |

### 5.2 Mapping from today's tokens

| Today (`globals.css`, `platform.module.css`, `shop-palette.module.css`) | New | Note |
| --- | --- | --- |
| `--ivory` | `--canvas` | |
| `--ink` | `--ink` | same name |
| `--surface` | `--surface` | |
| `--muted-text` | `--muted` | |
| `--edge-line` | `--edge` | stronger value for controls |
| `--action`, `--brand-emerald` | `--action`, `--accent` | |
| `--brand-mist`, `--brand-mint` | `--wash-1`, `--wash-2` | |
| `--radius-control`, `--radius-frame` | `--radius-m`, `--radius-l` | |
| `--motion-quick`, `--motion-panel`, `--motion-ease` | `--motion-quick`, `--motion-base`, `--ease` | |
| `.platform { color-scheme }` | removed | the switch fix |

### 5.3 Surfaces and colourways

The structure is shared; each surface may shift **colour values only**, which gives the "subtle colourways" Xyrel asked to keep:

| Surface | Colourway |
| --- | --- |
| Landing, sign-in, start-selling pages | The chosen palette (Q1) |
| Store | The same structure with the sage shop palette (`shop-palette.module.css`) mapped onto the same roles |
| Merchant screens and Admin extensions | The chosen palette; Admin keeps Medusa's own frame and gets light theming only |

## 6. Landing funnel

Frame: full-width bands, content at 94rem, one headline per band (two lines or fewer at every width), one idea per band, one action colour. Section grounds alternate: hero gradient, light wash, plain canvas, dark band, so the page has rhythm and no boxes. Copy below is the draft; "Basis" says why each statement is allowed.

| # | Section | Job | Draft copy | Basis |
| --- | --- | --- | --- | --- |
| 1 | **Hero** (prototyped) | The visitor learns what this is and what to do | H1 "Sell without holding stock." Lead "Merqloom sets up your online shop with an operator, connects it to supplier stock and keeps every order in one place." Primary "Start your shop". Text link "Explore the store". Quiet line "Assisted setup. A private preview before you publish." | Assisted setup and private preview exist (`(merchant)/onboarding`). Supplier stock records exist. Orders sit in native Admin. |
| 2 | **Problem and story** (prototyped) | The cost the visitor already feels | H2 "Start a shop, not a warehouse." Two short paragraphs, link "See how it works" to `/start` | Reasoning, no statistic |
| 3 | **Why Merqloom** | Four reasons, each with an animated drawing | "You run the shop, not the warehouse" / "One place for every order" / "Set up with a person, not a manual" / "Shoppers see where their order stands" | see claims table, section 8 |
| 4 | **How it works, 3 steps** | Remove the fear of starting | 1 "Tell us about your shop" 2 "An operator sets it up with you" 3 "Preview privately, then publish" | the three current steps, tightened |
| 5 | **Features** | What you get, as a list of spreads, not icon cards | Assisted setup; products, stock and orders in Admin; supplier stock kept apart from your own; private preview; separate sign-ins; an order page for each shopper | each item exists today |
| 6 | **Trust from what is true now** | Reasons to believe, no numbers | "Separate sign-ins for shoppers, merchants and operators." "An order belongs to the account that placed it, never to an email address." "Nothing is published until you preview it." "An operator reviews every shop request." | CLAUDE.md, ADR-008, the activation flow |
| 7 | **Quote offer** | Terms and price, when approved | Rendered from `platformOffer()` only when an approved offer exists (Q2) | `offer.ts` |
| 8 | **FAQ** | Remove last objections | Seven questions, reused and rewritten (section 8.3) | existing help and FAQ copy |
| 9 | **Final call to action** | Repeat the one action | H2 "Make room for your shop." with the same primary action as the hero | existing |
| 10 | **Footer** (kept, improved) | Navigation and reassurance | Same three columns (Merchants, Shoppers, Help) plus **Start selling** (How it works, Become a merchant, Become a supplier); the wordmark at large size; a faint grid or dot texture and a washed top edge; visible link underlines on hover and focus; Appearance control and Back to top | existing footer |

Testimonials: none, by decision. No logos, ratings or counts.

### Imagery (the picture floor)

The inspector wants at least four real pictures on a full page; the prototype has only two sections. For D1 I propose three honest picture sources and no stock photography: **(a)** real crops of our own screens, framed as product windows (merchant setup, order status), taken from the running app with synthetic data; **(b)** the catalog photos already in `public/catalog` (tray, pouch, desk mat) in a "see a shop" band, with captions that name the product and nothing else; **(c)** the drawings. Drawings never stand in for a product shot.

## 7. Illustrations: storyboards

All are our own in-code SVG, `role="img"` with a title and description, colours only from the tokens, one moving thing at a time, loops of 9 to 12 s, **static end state under `prefers-reduced-motion`** (no animation runs, verified), no external file, under 3 KB each (the two prototyped ones are 2,226 and 1,772 bytes). The animation is decoration: nothing is conveyed only by motion.

| # | Drawing (where) | Frames | Reduced motion | Prototype |
| --- | --- | --- | --- | --- |
| I0 | **Order route** (hero) | 9 s loop. 0 to 2.2 s the shop ring pulses as the order card appears; 0.7 to 4.1 s it travels the dotted route to Merqloom; 4 to 6 s the hub ring pulses while the card waits; 5 to 8.1 s it travels to the supplier; 8.1 to 9 s the supplier ring pulses and the card fades; the loop restarts | Card rests at Merqloom, no rings | Yes. `filmstrip-hero.png` |
| I1 | **Hand-over** (story) | 12 s loop. 0 s three tags (Stock, Space, Shipping) sit in your shop; 1.7 to 4.8 s they slide, one after another, to the supplier's shelves; 3.6 to 5.5 s the "Open" sign lights and stays lit; 9.6 to 10.6 s the tags fade; they return unseen and fade back in | Tags on the shelves, sign lit | Yes. `filmstrip-story.png` |
| I2 | **One place for every order** (why 2) | Three small order cards arrive from three directions; they stack into one ledger card with a line per order; a tick draws on the newest line | Stacked ledger, ticks drawn | Storyboard only |
| I3 | **Set up with a person** (why 3) | A checklist on the left; an operator pin moves in; each line draws its tick in turn; the last line says "Preview" | All ticks drawn | Storyboard only |
| I4 | **Shopper sees where it stands** (why 4) | A four-stop timeline; a marker moves to the next stop each 2.5 s and the stop's label fills in; it holds on the last stop | Marker on the last stop | Storyboard only |
| I5 | **Step glyphs** (how it works) | Three 64px drawings (a form, two people, a door opening). Each plays once when it enters the screen, then rests | Rest state | Storyboard only |
| I6 | **Footer texture** | Static dot grid with a washed top edge | n/a (static) | Storyboard only |

I0 and I1 colour mapping: strokes follow the container's ink (light on the teal hero, dark on light grounds, light on dark grounds); the order card and the "Open" sign use the palette's one action colour; soft fills are the ink at 7 to 8% over the surface. Each renders in both palettes and both appearances (`sheet-*.png`).

## 8. Wording sheet

Rules: no "demo", "fictional", "simulated", "sample", "synthetic", "not yet", "not available" or "coming". The public page says what Merqloom does now. One shared **test-mode notice** component, shown only while `isSimulationCheckout()` is true, replaces every inline phrase:

> **Test mode.** Orders placed here are tests. No payment is taken and nothing is delivered.

### 8.1 Landing page (`app/page.tsx`)

| Old | New |
| --- | --- |
| Title "Merqloom \| Assisted setup for independent shops" | "Merqloom \| Sell without holding stock" |
| Description "Create a merchant account and an operator connects you to your own store. Explore the demo store, which uses fictional products." | "Open your own online shop with an operator's help. Your supplier holds the stock; every order stays in one place." |
| "Set up your own shop with an operator's help." | "Sell without holding stock." |
| "Create a merchant account and an operator connects you to your own store. You name your shop, add products and preview it privately." | "Merqloom sets up your online shop with an operator, connects it to supplier stock and keeps every order in one place." |
| "The demo store uses fictional products. No charges or deliveries." | removed (the page is not the store). On the store pages the test-mode notice appears only in test mode |
| Hero image alt "A natural timber desk tray from the demo store" and caption "Demo store with fictional products" | replaced by drawing I0; its description is in the SVG |
| Section "What is not available yet": "Live payments, supplier ordering and delivery tracking are not available yet." and "The demo store simulates checkout. No payment is taken and nothing is delivered." | **section deleted** |
| "These steps are available now." | deleted; the list becomes the Features section |

### 8.2 Store, checkout, confirmation, order, help

| Where | Old | New |
| --- | --- | --- |
| `store/page.tsx:54` | "Orders are simulated. No charges or deliveries." / "Choose your items, then sign in to review your cart." | Test mode: the shared notice. Otherwise: "Choose your items, then sign in to review your cart." |
| `store/layout.tsx` | Account link hidden while simulating; link "Studio" | Account always shown (Co-Engineer, DX-A); "Studio" becomes "Merqloom" |
| `store/[handle]/page.tsx:88` | "Fictional product in a simulated store. No real payment, delivery or supplier is involved." | the shared notice (test mode only) |
| `store/[handle]/page.tsx:62` | strips a leading "Fictional " from descriptions | delete the regex once the seed text no longer says "Fictional" (owner: backend seed, ask Opus) |
| `store/cart/page.tsx:43` | "Your simulated order is ready to view." | "Your order is ready to view." |
| `store/cart/page.tsx:44` | "Keep this cart while we check your simulated order." | "Keep this cart while we check your order." |
| `store/cart/page.tsx:48` | "This cart is saved to your account. Checkout from your account is not available yet." | "This cart is saved to your account." (Q4) |
| `store/checkout/checkout-form.tsx:23` | "Use fictional contact details and an address in the Philippines." | Test mode: "Use test contact details and an address in the Philippines." Otherwise: "Enter your contact details and an address in the Philippines." |
| `store/checkout/checkout-form.tsx:32` | "Payment and shipping are simulated. Review the total before placing your order." | "Review the total before placing your order." plus the shared notice in test mode |
| `store/checkout/page.tsx:22` | "The simulated payment could not be prepared for this total. Please try again." | "The payment could not be prepared for this total. Please try again." |
| `store/checkout/page.tsx:24` | "Review your details before placing the simulated order." | "Review your details before placing your order." |
| `store/checkout/page.tsx:40` | "Keep this cart while we check whether the simulated order was placed." | "Keep this cart while we check whether your order was placed." |
| `store/checkout/page.tsx:75-76` | "The result is not yet confirmed…" / button "Check simulated order status" | "We haven't confirmed the result yet. Check the same cart to see whether the order was placed." / "Check order status" |
| `store/checkout/page.tsx:86` | "Payment and shipping are simulated. You won't be charged and nothing will be delivered." | the shared notice |
| `store/confirmation/page.tsx:33` | "Order #… is confirmed. Payment and shipping are simulated: no charge or delivery will take place." | "Order #… is confirmed." plus the shared notice in test mode |
| `store/account/orders/[id]/page.tsx:45` | "Payment and shipping are simulated." | the shared notice |
| `help/chapters.ts:18,20` | "In the demo store, a merchant records a shipment by hand. It marks a simulated order as shipped. No parcel is dispatched." / "Browse the demo store" | "A merchant records a shipment by hand and marks the order as shipped." / "Browse the store" (the dispatch sentence is dropped: it describes test mode only) |
| `(merchant)/access-form.tsx`, `store/account/page.tsx` | disabled "Continue with Apple / Google — Unavailable" | deleted (Q5) |

The "Order status pending" and "denied" states stay; they describe a state, not a future.

### 8.3 FAQ (landing)

| Question | Answer (draft) | Status |
| --- | --- | --- |
| What happens after I create an account? | "You return to setup with the same merchant sign-in. An operator assigns your store before you name your shop and open your workspace." | kept |
| Do I need to hold stock? | "No. Stock that your supplier holds is kept as a separate supplier stock record. Stock you hold yourself is yours to count and ship." | confirm (claim C2) |
| Who ships an order? | "Whoever holds the stock: you for your own, your supplier for theirs. Merqloom keeps the order and its status in one place." | confirm (claim C1) |
| Does saving a shop name publish my store? | kept, wording unchanged | kept |
| What does it cost? | Rendered from the approved offer, or "An operator will give you a quote after reviewing your shop." when none exists | Q2 |
| Is a quote request a commitment? | kept ("doesn't assign a store, publish anything, take payment or create a commitment") | kept |
| Is my shop separate from other shops? | "Yes. Each shop is its own deployment with its own accounts: shoppers, merchants and operators sign in separately." | ADR-008 |

### 8.4 Claims register (the table for `docs/conversion/CLAIMS_REGISTER.md`, DX section, in D1)

| ID | Statement | Evidence now | Status |
| --- | --- | --- | --- |
| C1 | Suppliers ship the orders for stock they hold | Dispatch records and API exist (`docs/verification/MQ-203B-DISPATCH.md`, `C5B-0-DISPATCH-API.md`, `C6-JOURNEYS-API.md`); real supplier shipping is not shown by any record I read | **confirm** |
| C2 | Supplier stock is kept apart from the merchant's own stock | Live FAQ copy; `modules/supplier` | verified |
| C3 | Every order is in one place | Native Admin orders, M1 acceptance | verified |
| C4 | Shoppers see their order's status on their own account page | `store/account/orders/[id]` | **confirm** (page exists; confirm it is on in production) |
| C5 | An operator sets up your shop with you | Activation and assignment flow | verified |
| C6 | You preview privately before publishing | Setup panel, protected preview | verified |
| C7 | Shoppers, merchants and operators sign in separately | CLAUDE.md, ADR-008 | verified |
| C8 | An order belongs to the account that placed it | No email-based ownership rule | verified |

## 9. Account menu

Shopper first. Auth0 shopper, Auth0 merchant applicant, operator and native Admin stay separate; **no email-based linking**.

| State | Wide screens (header) | Small screens |
| --- | --- | --- |
| Signed out | Plain links "Sign in" and "Create account" (shopper). A text link "Start selling" opens the start-selling menu entry | One "Menu" button opens a **side panel** from the right |
| Signed in | A button with the shopper's initial and "Account" opens a popover: who is signed in, **Orders**, **Account**, then a rule, **Become a merchant**, **Become a supplier**, then a rule, **Sign out** | The same list in the side panel |

Behaviour: native `<dialog>` for the panel (focus is trapped and restored, Esc closes, the page behind is inert); popover on wide screens with Esc, outside click and arrow keys; 44px targets; visible focus; no JS fallback is the page `/store/account`, which lists the same entries. "Become a merchant" says on the next page that merchant accounts are separate from shopper accounts. The Co-Engineer builds `components/account-menu.tsx`; I place it on `/` in D1 and restyle it in D2.

## 10. Start-selling pages

| Route | Page | Content | Primary action |
| --- | --- | --- | --- |
| `/start` | **How it works** | The dropshipping model in four plain steps: you run the shop, suppliers hold and ship stock, Merqloom routes orders, you see everything in one place. Then what Merqloom does for you today, from the confirmed claims in section 8.4 | "Become a merchant" and "Become a supplier" |
| `/start/merchant` | **Become a merchant** | Who it is for, what setup looks like (three steps), what the operator does, the quote when approved | "Start your shop" into the existing merchant sign-up (`/sign-in?mode=create`) |
| `/start/supplier` | **Become a supplier** | Who it is for, what a supplier provides (stock records, prices, ship-from), what Merqloom does with it | "Apply to supply" into the supplier application form (DX-P), `/start/supplier/apply` |

Sequencing: the supplier page links to the form only after DX-P merges, so there is never a dead link.

## 11. Motion

Lens: e-commerce, so polish first (Jakub), restraint second (Emil), delight only on the hero drawing (Jhey).

- Frequency gate: header and menu interactions are frequent: 130ms colour and press feedback only. Ambient drawings are rare, so loops of 9 to 12 s are fine.
- At most **two moving things per view**. Entrances: heading, then text, then picture, 60 to 90ms apart, rise 16 to 24px with opacity, **once**, transform and opacity only, and the content is visible without script.
- Every animation has a `prefers-reduced-motion: reduce` state that keeps the content and drops the travel. Measured on the prototype: **0 running animations**, token and tags in their end state.
- The deciding scroll behaviour stays native smooth anchor scrolling, already guarded by motion preference.
- No parallax, no scroll jacking, no auto-advancing carousel.

## 12. The prototype and the checks actually run

**What it is.** One static page (hero, story section, wordmark, header), outside the repository, using the real Manrope file and the brand mark, with both palettes as token blocks and the pattern the build will use (`data-palette`, `data-appearance`, `light-dark()`). Served from a loopback-only static server during capture and stopped afterwards. It is not the app: D1 builds the real page and gives before and after shots in the app.

**Shots** (`proto/`, contact sheets `sheet-320|390|768|1280|1440.png`): both palettes × light and dark × 320, 390, 768, 1280, 1440 (20 full-page renders). Also: `system-*-1440.png` (System with the OS in light and in dark, both palettes), `teal-light-320-text200.png` and `teal-light-1280-text200.png` (text at 200%), `reduced-motion-teal-dark-1440.png`, `focus-teal-light-1440.png`, `filmstrip-hero.png`, `filmstrip-story.png`, `palettes-board.png`, and the reference captures in `refs/`.

| Check | Method | Result |
| --- | --- | --- |
| Horizontal overflow | `scrollWidth > clientWidth` after each render | none, in all 20 renders |
| Text at 200% | root font size 200% at 320 and 1280 | no overflow, after I let the header wrap (it overflowed at first: the header utilities at 534px on a 320px screen) |
| Light, Dark, System | `data-appearance` and OS colour-scheme emulation | all three change the page in both palettes; System follows the OS |
| Reduced motion | emulated `reduce` | 0 running animations; card at Merqloom, tags on the shelves, sign lit |
| Keyboard | 8 Tab presses from load | reaches "Sign in" in reading order; the focus ring is visible (citron on teal) |
| Contrast | WCAG ratios computed from the hex values | table in 4.3; two findings fixed or recorded |
| Taste inspector (`inspect.mjs`, 1440, 768 and 390, both palettes) | real browser | **0 FAIL, 3 WARN each** with two rules allowed on purpose: `gradient` (Xyrel asked to keep gradient backgrounds) and `few-pictures` (the prototype is two sections; the page-level picture floor is covered by section 6, Imagery). The warnings: yellow-cream ground (Xyrel's D6 canvas, see 4.3), no footage, and little motion on a two-section page |
| Hero and story headlines | inspector | both two lines at every width, after I shortened the story heading from three lines |

**Not run:** the app itself, any Next build, lint or types (no code is committed), the C6 runner, a screen reader, a real phone, and the 400%-zoom reflow test. The side-panel menu and the entrance animations are specified, not prototyped.

**What I would still improve** (my own critique of the renders): the hero drawing is calm but small next to a 6vw headline at 1440; D1 should try it 15% larger and let the glow bleed past the frame. In palette A the hero and the page ground are close, so the hero reads quieter than B's; that is the palette's character, but it is a conversion trade-off Xyrel should see. The story drawing is clean and plain: it earns more with a second beat (the shop door opening when the sign lights).

## 13. D1 plan, deletions and reservations (after approval)

**Reserved (contract) plus two additions (Q7):** `page.tsx`, `platform.module.css`, `components/brand*`, new `components/illustrations/*`, the `/start` routes, `components/studio-menu.tsx`, `studio.module.css`, `scripts/platform-browser.js`, the CLAIMS_REGISTER DX section, `docs/verification/DX-1-LANDING.md`, **plus** the token block in `globals.css` and `scripts/merchant-quote-panel.test.mjs`.

**Delete** (nothing hidden, nothing future-only): `components/studio-menu.tsx` and `studio.module.css` (no importer; palette A is recorded in this brief), `components/platform-menu.tsx` (replaced by the account menu and the side panel), the "What is not available yet" section, the hero demo figure, the disabled provider buttons (Q5), and the `Fictional` regex once the seed is clean.

**Required test:** the theme switch visibly changes `/`. In `platform-browser.js`: set `data-appearance` to light then dark, assert the body background and the hero token differ and that no element under the page sets `color-scheme`. Red first against `7ee293c`, where it must fail.

**Rollback:** revert the D1 PR; the old page returns. Nothing in D0 changes behaviour.
