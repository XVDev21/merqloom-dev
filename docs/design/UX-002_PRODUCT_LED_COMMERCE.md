# UX-002 · Product-led Commerce

Approved by the owner on November 29, 2026. Direction B is the public design and interaction reference. UX-002 starts from accepted UX-001 (`2c8ac559d743a5365567da43e71fc2172f9338ae`). The approval covers the direction and rollout. Sol reviews each implementation slice against the rendered result.

## Design source

- [Approved Studio desktop](ux002/studio-desktop.jpg) · [Phone](ux002/studio-mobile.jpg) · [Brand sheet](ux002/brand-board.png) · [Interaction recovery example](ux002/interaction-recovery.jpg)
- [Favicon](ux002/favicon.ico) · [192 px icon](ux002/mark-192.png) · [512 px icon](ux002/mark-512.png)
- [Manrope Latin variable font](ux002/manrope.woff2) · [Font license](ux002/manrope-OFL.txt) · [Generated concept visualization](ux002/concept-visualization.webp)
- The shared workspace has the interactive design review at `UX-002 Design Review/index.html`. Open `operations.html` for B, `interaction.html` for testable state and panel examples, and `Proposal.md` for the research and alternatives. The checked-in captures and this specification are the durable references. The lab uses fixture data. Application behavior follows actual server responses.

## Art direction and content

Lead with **Every order. In view.** Pair the Deep Forest opening with a Mint **Try the demo store** action to `/store`, a secondary jump to the workflow, and a carefully cropped merchant fulfillment view on the same screen. On phones, show the promise and action first and the proof immediately below. Use a compact sticky masthead with the woven M, a short nav, and a keyboard-accessible mobile disclosure. Carry the story through the light asymmetric capability layout, focused FAQ, strong closing action and simple footer. Keep the existing route identities and the `/roadmap` redirect.

An independent merchant or evaluator wants to see whether the shopping experience connects to an order they can actually fulfill. The story follows the verified PHP 460 Natural desk-tray test order from Store confirmation to manual fulfillment in Admin. Use sanitized crops of the [accepted evidence](../verification/M1_ACCEPTANCE.md). Remove tracking codes, customer and staff details, implementation labels, and old navigation from any public asset. Label recorded interface proof and generated concept imagery accurately. Compare Natural and Walnut using the verified price and media sources. Show the live product link and keep the public preview browse-only for the pouch.

Use concise commerce language. Put test-order terms at preview entry, before the final action and on confirmation. Describe the test order as such and keep any mock supplier operation explicitly simulated when demonstrated. Describe manual fulfillment by authorized merchants. Keep development schedules, public roadmap links, technical names and unsupported live claims out of marketing content. Reuse the [claims register](../conversion/CLAIMS_REGISTER.md).

## Shared tokens

| Role | Approved starting point |
| --- | --- |
| Primary brand | Deep Forest `#0B2421`, Mint `#A7E8CF`, Emerald `#0B7565` |
| Content and surfaces | White `#FFFFFF`, Graphite `#172831`, Mist `#E8F1ED`, Ivory `#F6F5F0` |
| Warm accents | Champagne `#D9AA60` with dark text where contrast passes |
| Typography | Manrope variable with system fallback, expressive short headings and tabular numerals for totals. Review the font license and self-host only the needed files. |
| Geometry | Fluid gutters and responsive sections, 4 px spacing base, controls roughly 6–10 px radius, frames 14–18 px, 44 px touch targets where practical |
| Depth and focus | Use solid surfaces for reading and inputs. Confine the gradient to the interface proof frame. Use elevation for overlays, with a visible high-contrast focus ring. |

The prototype measured Mint on Forest at 11.71:1 and Emerald on White at 5.60:1. Verify production states, graphical controls, focus and error contrast independently. Use CSS custom properties and the existing styling conventions. Extract shared components when real consumers share behavior.

## Interaction standards

| Area | Design and behavior |
| --- | --- |
| Motion | Use a restrained entrance for supporting hero media, quick hover and press feedback, and a short crossfade in a reserved product frame for a genuinely changed finish. A starting range is 100–150 ms for control feedback, 160–230 ms for finish changes, and 180–240 ms for panels. Use CSS opacity and transforms. Keep frequent and keyboard-driven operations immediate and honor reduced motion. |
| Pending and initial load | Bind feedback to real pending operations. Preserve server-rendered catalog, product and form entry points. Use stable button dimensions and scoped pending text or a small indicator on navigation and mutations. Reserve space for any content-shaped skeleton in optional asynchronous regions. |
| Refresh, partial and stale | Keep prior usable content during refresh, suppress superseded results, and mark any unconfirmed data. Keep URL filter state. Clearly distinguish confirmed results, empty results, partial results, failed refreshes, unavailable resources and stale data. Provide a useful retry, reset or back action. |
| Forms and mutations | Provide default, hover, focus, press, pending, disabled, validation, failure and confirmed treatments. Keep valid input where supported. Prevent concurrent duplicate submissions while retaining legitimate retry. Treat payment, cart totals, stock, fulfillment and order completion as server-owned. Preserve the same-cart recovery path for uncertain completion. |
| Panels and notices | Start with native disclosures, inline status, and existing soft navigation. Use native dialog or a verified accessible existing primitive when a modal earns its place. Keep focus contained, close on Escape where appropriate, restore focus, and manage background scroll. Keep the full-page cart route even if a drawer is later approved. Use inline errors and restrained, dismissible notifications for confirmed actions. |

Keep progressive enhancement. The previous route-wide streaming fallback hid completed catalog content for users without JavaScript. Reuse targeted link and form feedback and verify no-JS output before accepting any loading change. The lab demonstrates state treatment. It does not add screens, commerce logic, or dependencies to the application.

## Review and rollout

1. **Studio and shared visual foundations.** Deliver the new landing page, brand assets, shared shell conventions and a small set of state tokens. Verify this slice before carrying the system into commerce pages.
2. **Browse and select.** Refine the Studio proof and apply the approved system to catalog, product detail, search and filters. Review the three pages together on phone and desktop. Keep data and route contracts and verify keyboard, no-JS, unavailability and selection behavior. The [slice 2 handoff](../handoffs/TERRA_UX-002_BROWSE_AND_SELECT.md) sets the owner’s visual review gate before checkout adoption.
3. **Review and complete.** Apply the system to cart, checkout and confirmation and verify totals, form validation, retries and creation of the final order. Use the standards on future custom merchant surfaces while preserving native Admin.

The concepts passed the four-width Playwright check, no-JS finish and menu checks and the controlled interaction lab. Design Taste still reported five findings on B, including the localized gradient, structural lines, outline treatments and low motion count. Re-check the actual implementation. Record any justified exceptions without claiming a clean inspector result. Visually compare production renders at 360, 390, 768, 1280 and 1440 px. Use the existing mobile lab conditions and compare changes with current evidence rather than judging performance from screenshots.
