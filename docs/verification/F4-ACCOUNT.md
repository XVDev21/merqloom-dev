# F4 · account view and cart guards (U)

Base `9a50e64`. The pages use S's exports (`savedCartView`, `SavedCartView`, `cartLookupPath`) and session fields (`retrieved`, `cartLookup`), so this change builds only together with S's F4 work (PR #191). It must not be merged alone.

## What changes on screen

| Situation | Screen |
| --- | --- |
| Saved cart found and checked | Account: "This is the cart saved to your account.", its lines and subtotal, no Edit cart |
| Confirmed none | Account: "Your account has no saved cart." |
| Not confirmable | Account: "We couldn't load your saved cart right now." with "Try again" (plain form POST) |
| Revoked | Signed-out view on the first render, no identity |
| Retrieved cart on the cart or checkout page | "Saved to your account" notice, or redirect to the account; nothing read for it there |
| Unverified cart on the cart page, or a blocked Add with no cart | "Cart temporarily unavailable", "We couldn’t verify this cart. Go to your account to try again.", link to the account |
| Unverified but readable guest cart | Cart as usual; a stale `?error=account` notice is not shown |

The account section carries `data-saved-cart="saved|none|unavailable|revoked"`. No CSS changed.

## Checks (offline, disposable `mq-dxa:dependencies`, Node 22.23.4, no network)

- `scripts/f4-account.test.mjs`: 10 of 12 failed on the unchanged pages (the 2 passing are regression guards), 12 of 12 pass after the change.
- `f3-cart`, `dx-2-store` and `auth-02` tests pass. `cart-checkout` and `c1-ownership` fail the same way on base (they need `.env.local` and a database).
- With S's final candidate `7d18056` merged into this branch: storefront `tsc --noEmit` clean, `eslint .` 0 errors (1 existing warning in `appearance.tsx`), backend `tsc --noEmit` clean, and `f4-account`, `f4-cart-lookup`, `f3-cart`, `dx-2-store`, `auth-02` 81 of 81.

## Not run yet

- Browser checks and the before/after gallery (five widths, three themes, 200% text, keyboard, no script). They need the combined stack and the memory guard (4 GiB); about 2 GiB was available.
- Xyrel's screenshot approval.

## Open for screenshot review

The signed-in panel keeps its existing title and heading ("Your cart summary", "Items in this cart") above the none and unavailable messages. Changing them needs `entry-panel.tsx`, which is outside this scope.

## Rollback

Revert this commit; no data or schema changes.
