# Merqloom design refresh · Review proposal

**Owner review pending.** This proposal revisits Studio, catalog and Desk Tray as one journey. The implementation baseline is accepted [PR #26](https://github.com/XVDev21/merqloom-dev/pull/26) at `48e1cb71129cee84ddb45d0bc85b18cb8be5aeba`. Open the local HTML files in a browser from the shared checkout. The prototype uses the existing product art and recorded test order. Its live links lead back to the usual demo on port 18000.

- [Studio](ux002-refresh/index.html) · [Catalog](ux002-refresh/store.html) · [Desk Tray](ux002-refresh/desk-tray.html)
- [Desktop walkthrough](ux002-refresh/walkthrough-desktop.jpg) · [Phone walkthrough](ux002-refresh/walkthrough-phone.jpg) · [Display type comparison](ux002-refresh/display-type.jpg)
- [Draft implementation handoff](../handoffs/TERRA_UX-002_DESIGN_REFRESH.md)

## Reference decisions

I opened all four references in Chromium. The shopping CTA and product route were inspected on PartStack. Its public product route presented a members-only gate, so the product list itself supplied no evidence for Merqloom’s cards.

| Reference | What I observed | Application to Merqloom |
| --- | --- | --- |
| [PartStack](https://partstack.vercel.app/) | Strong red-to-navy product stage, clear browse CTA, Montserrat display with Open Sans body, and a quiet light section after the hero. | Use a two-field product hero with one salient shop action. Let calmer Store pages put products first. |
| [Xyrel Vaughn](https://xyrelvaughn.com/) | A subtle grid, one strong accented headline phrase and small labels attached to concrete portfolio proof. | Give the second headline line a clear accent. Attach the shipped tag to the recorded order where it conveys a fact. |
| [Veltrix](https://veltrix-frontend-j2ge.onrender.com/) | A single vivid accent punctuates a dark opening. A media frame carries most of the detail below. | Stage the collection illustration in one concentrated visual area and keep body copy on a stable readable surface. |
| [FAMEConnect](https://fameconnect.onrender.com/) | Large serif hierarchy, warm supporting accents and event categories below a dark opening. | Use a warmer editorial mood and foreground the wood and canvas. Keep serif as a display-only candidate if the owner prefers a more traditional tone. |

## Visual direction

- **Composition.** Enlarge the product image and put the recorded fulfillment beside it as a small readable receipt. Two fine circles and one accent dot follow the circular framing across Studio and the catalog banner. Tray imagery and purchase controls get quiet backgrounds. The circles are decorative, ignore pointer events and stay behind content.
- **Palette.** Deep Forest `#0B2421` anchors the brand. Warm Ivory `#FAF9F3` and pale greens support reading and shopping. Lime `#E5F48A` is reserved for the primary Studio action and one headline accent. Mint holds the confirmed shipped state; Mist distinguishes browse-only information.
- **Typography.** Prototype Bricolage Grotesque 800 only for display and product headings. Its strong weight and compact letter spacing visibly distinguish the hero. Keep Manrope for navigation, body, fields, labels and tabular prices. On phones the display drops fluidly; the subtitle stays at least 16 px with 1.6 leading and a comfortable line measure. Bricolage was preferred to Fraunces for this pass because it preserves the geometric voice on both the commerce cards and the hero. A Manrope-only version is the fallback if the added display font fails the measured budget. The reference guidance distinguishes reading measure and hierarchy from brand expression. [USWDS typography](https://designsystem.digital.gov/components/typography/) · [Material typography](https://m2.material.io/design/typography/understanding-typography.html) · [Bricolage Grotesque](https://fonts.google.com/specimen/Bricolage+Grotesque) · [Fraunces](https://fonts.google.com/specimen/Fraunces)
- **Badges and subtitles.** “Shipped”, “Merchant stock” and “Browse only” describe actual state, in sentence case with wording that works without color. Buttons and finish choices keep distinct interactive shapes. Use subtitles for the next shopper decision, with demo terms at consequential actions. Avoid filler eyebrows, unsupported urgency and repeated badges. [GOV.UK tags](https://design-system.service.gov.uk/components/tag/)
- **Motion.** Keep the background geometry still. Add short, pointer-only image feedback to product cards and a 220 ms finish-image fade in the prototype. Keyboard interactions and reduced motion use an immediate change. The live implementation continues to bind its image ring and pending state to the actual request.

The prototype uses approved [catalog illustrations](CATALOG_MEDIA.md) and the existing concept image and recorded fulfillment crop from [Studio evidence](../verification/UX-002-STUDIO.md). The display specimen is a fixed Latin Google Fonts WOFF2 at optical size 64 and weight 800, 38,884 bytes. Its [SIL OFL 1.1 license](ux002-refresh/bricolage-OFL.txt) is bundled. The prototype uses static fixture prices so design changes can be reviewed without commerce writes. Live prices, availability and order actions still come from the existing commerce routes.

## Rendered verification

Playwright opened each file at 320, 390, 768 and 1440 px. Both fonts and all images loaded in all 12 views. No horizontal overflow was observed. The first catalog price fits into the opening desktop and phone viewports. The Studio → catalog → Desk Tray path and Walnut image and price switch passed with keyboard and without JavaScript. The finish change had no transition in reduced-motion mode. The review boards use actual browser captures.

Design Taste inspected Studio at 390, 768 and 1440 px. Its rules flag the requested gradient, the depth treatment on the receipt, the limited evidence images and motion, and the concept image caption. Those are recorded design choices for review. An initial inspector run from outside the checkout misresolved the existing media paths. Running from the checkout root resolved the missing image and font findings. The preview uses UI/UX Pro Max for hierarchy, Design Motion Principles for interaction restraint and Commerce Conversion Strategy to ground the order proof and demo terms. The prototype has no production performance claim.

## Review decision

Review the three opening compositions together at phone and desktop size. Confirm the amount of background geometry, whether Bricolage feels right next to Manrope, and whether the order proof belongs in the hero at this scale. Sol then owns the first live visual pass with Terra’s implementation support. Cart, checkout and confirmation follow the next rendered approval.
