# Buyer pages proposal · order history, order detail, cart review, address book

31 December 2026, U (Sonnet). Milestone B preparation. **Proposal only: nothing here is approved or implemented.** Every visible change needs Xyrel's answers and screenshot approval under the design lock. Read from `ae613c1`; not rendered. Patterns refer to "Shared patterns inventory" in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). Paths are under `apps/storefront/src/app/store/` unless stated.

## What already exists

| Page | Today |
| --- | --- |
| Order history, `account/orders/page.tsx` | Signed-in only. Ten per page, up to 100 pages. Each row is one link: number, date (Manila), state label, total (`orders.module.css`). Empty, "no older orders", denied, temporarily unavailable with Retry. |
| Order detail, `account/orders/[id]/page.tsx` | State label, "Next:" line, number, total, "Refresh status", back link. Unavailable, not in your account, temporarily unavailable with Retry. Also serves the supplier-proof buyer. |
| Order states, `apps/backend/src/modules/order-state/rules.ts` | 15 states with separate buyer and merchant wording, already in use. |
| Order data, `apps/backend/src/api/store/orders/access.ts` | id, number, currency, total, state (key, label, next, `expected_by` only when late, refunded amount, refund pending). **No lines, address, dates of change or tracking.** |
| Cart review, `cart/review/page.tsx` | Signed-in only, read-only lines, item subtotal, "Edit cart", "No payment is taken.", and many refusal states. |
| Address | One optional address inside the profile form (`account/settings-panel.tsx`). No address book. |
| Loading | No `loading.tsx`; pages are server rendered. |

## Common layout

| Width | Frame |
| --- | --- |
| 320, 390 | One column. Gutter as today. Row facts stack; actions wrap to full width where the words need it. |
| 768 | One column for lists. Two-column pages switch at 760px (`.columns`), so 768 is two columns: main and a 17rem side. |
| 1280 | `.columns` (about 1.45 : 0.8). Lists stay readable inside the store measure. |

Rules for all: one h1; no sideways scroll or mid-word splits at 320px with 200% text; 44px targets; visible focus; no movement without `prefers-reduced-motion: no-preference`; a failed read is never shown as empty; nothing private for guests or after sign-out.

**Loading.** Today the browser's own navigation wait plus `store/navigation-pending.tsx` on links that use it. Proposal: keep this; do not add skeletons without approval.

## 1. Order history

**Structure.** h1 "Order history"; `<ul class="list">` of one-link rows; "Newer / Older orders"; back link. The existing grid (`minmax(10rem)`) already gives 1 column at 320/390, about 4 at 768 and 1280. No layout change proposed.

**States.** Empty: today "You have no orders yet." Add the existing "Browse products" action. Error and retry: existing `.message` panel; add "Your orders are not affected." Older-page empty and denied: unchanged.

**No JS.** Works fully: links and server render.

**Reuses.** `orders.module.css`, `.message`, `TestModeNotice`, `money`.

**Open questions that change it.** Order states and wording (the label in each row). Whether a row needs items or a thumbnail (needs new data). How long history is shown.

## 2. Order detail and tracking

**Structure.** Back link; h1 "Order status"; then:

| Block | Pattern | Data today? |
| --- | --- | --- |
| State, next step, expected date, refund line | `.paper` card | Label and next yes; expected date only when late; refunded amount yes |
| Tracking | second card | No |
| Items | `ReceiptLines` | No |
| Totals | `OrderTotals` | Total only |
| Delivery address | card with text lines | No |
| Help | link to `support/page.tsx` | Yes |

At 320/390 the order is as listed. At 768/1280: left column items, totals, address; right column state, tracking, help. In the HTML the state comes first so it is read and seen first on a phone.

**Tracking states, never merged.** "No tracking yet" / carrier and reference / "We couldn't check tracking." with a Retry link. Show the tracking card only when a source exists; otherwise leave it out.

**Timeline.** `components/illustrations/order-timeline.tsx` is a fixed marketing drawing (Placed, Confirmed, Shipped, animated marker). Do not use it for a real order. A step list would be **new** and needs approval; the label and next line are enough for a first version.

**States.** Unavailable, not in your account and temporarily unavailable stay as they are. If items load fails but the state loads, show the state and "We couldn't load the items." with Retry.

**No JS.** Server rendered; Refresh is a link.

**Reuses.** `transaction.module.css` (`.journey`, `.paper`, `.columns`, `.returnLink`), `order-totals.tsx`, `receipt-lines.tsx`, `.message`.

**Open questions that change it.** Which states and words a buyer sees (15 exist; confirm "Contact the store" has somewhere to go). Tracking source and who enters it. Show delivery address and items (needs a reviewed data contract). Cancel or return actions (returns are deferred).

## 3. Cart review

**Structure.** Unchanged: h1; lines on the left; `.paper` "Cart summary" on the right from 760px, below on phones; "Edit cart"; "No payment is taken."

**Additions.** A changed or unavailable line gets a text notice under that line with a link to edit. A "Deliver to" card above the summary once an address book exists, with "Change". Delivery and tax are named as not yet calculated, never shown as zero.

**States.** Keep every existing state (guest, saved to account, unverified, conflict, expired, order placed or pending, empty, currency unavailable, Retry). Only proposal: the guest view gets a sign-in action as well as "Go to your cart".

**No JS.** Server rendered; no script needed.

**Reuses.** `.columns`, `.cartLines`, `.paper`, `.totals`, `CartThumbnail`, `.message`, `ActionIcon`.

**Open questions that change it.** Does a price or availability change **block** continuing, or only **warn**? (Block: the notice is `role="alert"` and the continue action is withheld with the reason beside it. Warn: `role="status"`.) Is there a delivery estimate before checkout? Do saved items appear here ("save for later" would add a row action and depends on the saved-items answer)?

## 4. Address book

**Structure.** A section of the account page ("Delivery address" anchor, already there), or its own page if more than a few addresses are allowed. List of addresses: name line, mobile, street, city, province, postal, "Default" in words; actions Edit, Delete, Make default. "Add address" below. Add and edit use one form with the existing fields and messages.

| Width | List |
| --- | --- |
| 320, 390 | One address per row; actions wrap under the text |
| 768, 1280 | Auto-fit cards at 20rem (`.cards`), so two across where there is room |

**States.** Empty: "No saved address yet." with Add. Error: "We couldn't load your addresses. Nothing was changed." with Retry, never the empty state. Save outcome: existing account notice, focused; first refused field focused. Delete: a confirm step on its own page or in a native `<details>` naming the address (**new** pattern, needs approval). Repeat submits must not create a second address.

**No JS.** Every action is a native form post and redirect; no address or name in a URL, only an opaque reference.

**Reuses.** `settings-panel.module.css` (`.card`, `.fields`, `.field`, `.notice`), `PendingButton`, `profile-fields.ts` rules.

**Open questions that change it.** Maximum number of addresses (decides section or page). Recipient name and mobile per address. Barangay as its own field. Free text or lists for province and city. What happens to the address already in the profile.

## Saved items

Not designed here. The answer (device only, or account) changes cart review ("save for later") and adds a page. Note for that decision: saved products stay in the browser after sign-out.

## Suggested first slice
Order history empty and error copy, then order detail layout with only the data that exists today. Both need no new contract. Items, address, tracking and the address book each need one.
