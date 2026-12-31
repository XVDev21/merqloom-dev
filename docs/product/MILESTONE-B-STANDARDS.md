# Milestone B standards · buyer experience · 31 December 2026

Status: the standard for Milestone B, set at Xyrel's direction ("make a standard output for now"), with his decisions on saved items. The others are defaults drawn from common practice in the apps PH buyers use and from the existing code. Xyrel can change any of them; each change is one line here.

## 1. Saved addresses
- **Standard:** up to **10** saved delivery addresses per buyer, exactly one default. Add, edit and delete; delete asks once; the default can't be deleted until another is chosen.
  - Why 10: Shopee PH, the reference app for PH buyers, allows 10. Amazon and Lazada publish no cap; Shopify checkout shows 5 at a time. 10 covers home, work, family and a pickup point without a long list.
- **Checkout:** shows the default with "Change", which lists the saved addresses plus "Add a new address".
- **Storage:** native Medusa customer addresses (Medusa owns commerce), read and written only through the bound-customer signed route used by the profile. The 10 cap and the PH field rules (street, city or municipality, province, postal code, 09XX or +63 phone) are enforced server side.
- **Today:** the profile holds one delivery address. This becomes address 1, and the default.

## 2. Order states and wording
- **Standard:** the order list groups orders the way PH buyers already know: **To pay, To ship, To receive, Completed, Cancelled, Returns and refunds** (Shopee's buyer tabs). The list shows the group; the detail page keeps the precise label and next step from the order-state module (about 15 states, buyer wording through wordingFor).
- **Mapping** (confirmed against rules.ts, 31 Dec):
  - To pay: awaiting_payment and payment_failed.
  - To ship: paid_sending, confirmed, preparing, retrying (a supplier request still pending), late (the expected date passed before shipping) and supplier_problem.
  - To receive: partly_shipped, shipped and partly_delivered.
  - Completed: delivered.
  - Cancelled: cancelled.
  - Returns and refunds: partly_refunded and refunded.
- **Tracking:** shown only when a source exists. Otherwise the detail page says "No tracking yet" and never shows a made-up step.

## 3. Price changes between adding and paying
- **Standard: never silent, never stale, block only what can't be bought.**
  - **Checks:** the server reprices the cart (Medusa) on every cart view, on cart review and at checkout. The order always uses the server price, never a price the page remembers.
  - **Changed prices:** if a line's price changed since it was added, the line shows "Price changed from X to Y", the totals update, and **placing the order needs one explicit confirmation** ("Review changes and continue"). Increases and decreases are both shown. Nothing is placed at a price the buyer hasn't seen.
  - **Unavailable items:** an item that's unavailable or out of stock blocks only its own line: remove it or save it for later. The rest of the cart continues.
- **Why:** Baymard's research shows that charges revealed late, or away from where they changed, are a leading cause of abandoned checkouts, and that buyers misread changes they weren't shown. This matches the existing copy, "Prices were checked again, so review it before…".

## 4. Saved items (Xyrel's decision)
- **Signed out:** saved items stay in this browser only, labelled **"Saved on this device"**. This is the existing catalog-favorites list, merqloom.saved-products, up to 200.
- **Signed in:** saved items are **saved to the account** and follow the buyer to every device they sign in on.
  - **On sign-in:** the device's list merges once into the account (duplicates dropped, up to 200), then the device list is cleared.
  - **On sign-out:** the account's list is not left on the device. A shared computer shows the next person nothing of the last buyer's.
  - **Storage:** Medusa has no native saved-items module. The proposal is native customer metadata (one key, a list of up to 200 product ids), written through the same bound-customer signed route. That means no new table or migration, and it's reversible. A dedicated module is the fallback if lists need sharing or search later.
  - **Database proof:** buyer A's list is never readable or writable by buyer B; a tampered, replayed or expired assertion changes nothing; the merge is idempotent.

## Principles kept
- PH first; prices in the store currency.
- Medusa owns the data.
- Identity comes only from the bound customer, never from email.
- Uniform refusals.
- Each feature is behind its flag until accepted.
- Live proof only in disposable infrastructure.
- No look change merges without screenshot approval (design lock).

Sources: Shopee PH help (addresses; order status); Shopify community (checkout shows 5 addresses); Baymard (apply changes instantly and close by; cart abandonment); Shopware, Adobe Commerce and commercetools docs (guest list merged once on login).
