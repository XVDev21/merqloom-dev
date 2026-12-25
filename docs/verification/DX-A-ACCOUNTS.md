# DX-A: shopper-first sign-in

Contract: `docs/handoffs/DX-0-DESIGN-AND-ACCOUNTS.md`. Behaviour and existing styles only; D2 restyles.
Visual changes in this work wait for Xyrel's approval of the before-and-after screenshots.

## What changed

- The store header shows **Account** in every checkout mode. It was hidden whenever simulation checkout was on.
- Its menu says who is signed in, and offers sign in, create account, your account, sign out, and the merchant route.
  "Sign in" and "Create account" are the shopper's, and return to the page they were used on, else `/store`.
- Protected merchant pages send a signed-out visitor to `/sign-in` with a return path, and bring them back.
- A signed-out shopper on an order page signs in and returns to it. A signed-in shopper who does not own the order still
  gets the same "Order unavailable" view.
- The shop workspace says the operator manages products with a separate operator sign-in. There is no Admin link:
  C2-PRODUCT stands (Xyrel, 25 December 2026).
- Apple and Google appear only when that sign-in works. The disabled buttons are gone from both sign-in pages.
- On phones the store header puts its links on their own row, and below 850px the account panel spans the screen. Before
  this, the appearance control covered the open menu.

## Return paths

`store/account/return-path.ts` and `(merchant)/sign-in/return-path.ts` each accept a fixed set of same-origin paths.
Anything else, including `https://…`, `//host` and another area of the site, falls back to `/store` or `/onboarding`.

## Buyer cookie

The buyer session cookie's path widened from `/store/account` to `/`, so the store header can say who is signed in.
`httpOnly`, `SameSite=Lax` and `Secure` are unchanged. No merchant or `(preview)` code reads it:
`scripts/dx-a-accounts.test.mjs` fails if any file there names the buyer cookie, `auth0`, `identity` or `ownership`
from `store/account`. Buyer, applicant, operator and native Admin identities stay separate, and nothing links them by email.

## "I signed in but I can't see my shop"

Reproduced on the old build (67a04fc) and the new one, in the disposable stack, with simulation checkout on.

| Step | Old build | New build |
| --- | --- | --- |
| Store header, signed-in shopper | Studio, Cart, Appearance. No account, no sign out | Account menu with the address signed in |
| Store header, signed-in merchant | The same. No route to the shop | Account menu with **Shop setup** |
| Signed out on `/onboarding/quote`, then create account | Lands on `/onboarding` | Lands on `/onboarding/quote` |
| New merchant account | "Your account is ready. An operator will assign your shop." | Unchanged |
| First visit after the operator assigns the shop | "Name your shop." | Unchanged |

So there are two reasons a signed-in person sees no shop. The header gave no way back to it, which this change fixes. A new
merchant account also has no shop until an operator assigns one, and a shopper account never has one: it is a separate
identity. Both are unchanged.

A merchant who is not also signed in as a shopper sees "Sign in" and "Create account" in the store menu beside
"Shop setup". Those are the shopper's, as the contract says. The landing page header (`app/page.tsx`, outside DX-A) still
offers "Merchant sign-in" to a signed-in merchant.

## Changed checks

- `scripts/c6-browser.js`, `denials` phase: a signed-out visit to an order page now expects the sign-in page, signs in and
  lands back on the order. It expected "Order unavailable".
- `scripts/c6-browser.js`, `expired` phase: an expired buyer now expects the sign-in page and no order data.
- `scripts/merchant-google-panel.test.mjs` and `scripts/merchant-google-browser.js`: they required a disabled Apple button,
  and a disabled Google button when Google is off. They now require that neither exists.
- `scripts/merchant-google-panel.test.mjs` and `scripts/merchant-presentation-read.test.mjs`: module stubs for the new
  return-path file. No assertion changed for that.

## Checks run

Red first: the DX-A unit tests were written before the code and failed, then passed. The one exception is the buyer
cookie assertion, which guards a property that already held. The four provider-button tests failed before the buttons were
removed.

At head `bc6125b` (the commit after it adds only this note):

| Command | Result |
| --- | --- |
| `node --test scripts/dx-a-accounts.test.mjs` | 17 passed |
| `node --test scripts/merchant-google-panel.test.mjs` | 28 passed |
| `node --test scripts/merchant-quote-panel.test.mjs` | 36 passed |
| `node --test scripts/merchant-publish-panel.test.mjs` | 19 passed |
| `node --test scripts/merchant-setup-panel.test.mjs` | 9 passed |
| `node --test scripts/merchant-presentation-read.test.mjs` | 7 passed |
| `node --test scripts/c1-receipt-privacy.test.mjs scripts/c1-buyer-ownership.test.mjs scripts/merchant-product-boundary.test.mjs` | 6 passed |
| `tsc --noEmit` (storefront) | passed |
| `eslint` (storefront) | no errors, one warning already on main |
| `node scripts/dx-a-runner.mjs --before 67a04fc` | recorded the old build |
| `node scripts/dx-a-runner.mjs` | passed |

The unit tests, type check and lint ran in a disposable container with no network.

The DX-A browser run covers the shopper journeys (return to the page, create account, cancel, guest cart, open-redirect
refusals, keyboard, focus, Escape, outside click, no JavaScript, reduced motion), the merchant return paths, the assigned
workspace, and the header and menu at 320, 390, 768, 1280 and 1440px in light, dark and system: overflow, panel on screen,
text contrast of at least 4.5:1, targets of at least 44px, and the menu at 200% text.

Screenshots for approval are in `.git/merqloom-handoffs/` of the preview repository:
`dx-a-shots-before-a385f55d9efb` and `dx-a-shots-after-890c3789f1d5`.

`node scripts/merchant-google-runner.mjs --ui bc6125b6309a122c3dee8fbba0196729ff9d454e` passed: the Google flow stages and
every browser phase of the changed `merchant-google-browser.js`. The full C6 run (`node scripts/c6-runner.mjs`) is made at
the final head and its result is in the pull request.

Design guidance read: `playwright-cli`, `commerce-conversion-strategy` and the first part of `ui-ux-pro-max`. The motion and
taste skills were not read; the only motion added is a 120ms fade that is off under reduced motion.

## Data boundaries

Every run used disposable containers on an internal network with no published ports, `tmpfs` databases, a synthetic
buyer issuer (`https://buyer.example.test`) and `example.test` accounts made for the run. No provider, tenant, real
account, payment or deployment was touched.

## Limitations

- The order page exists only in the supplier routing proof, and it reads that proof's email-and-password buyer, not the
  Auth0 shopper the header shows. A signed-out visitor is sent to that buyer's sign-in. An Auth0 shopper has no order page
  yet.
- Google sign-in for merchants still lands on `/onboarding`: the provider round trip does not carry the return path.
- There is no "Orders" menu entry yet: the order list is the next task. "Become a supplier" arrives with DX-P.
- The store page scrolls sideways at 200% text: 153, 83 and 16px at 320, 390 and 768 before this change, 44, 9 and 16px
  after. The menu itself stays on screen. Fixing the rest belongs to D2.
- The setup, presentation, publication and quote screens were not opened after assignment in the DX-A browser run, which
  has no backend for those proofs. Their own runners cover them; DX-A changes only where a signed-out visit goes.

## Rollback

Revert the pull request. There is no migration and no stored data. A buyer cookie issued at `/` while this was live stays
until it expires or the shopper signs out; after a revert the account pages still receive it.
