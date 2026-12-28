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

## Browser run (28 Dec, disposable stack, S `dc3f304` + U `dfa9f18`)

- Q's journey with screenshots added: 48 of 50 steps. The two failures are write checks on the lookup side (a stale update answering `error=expired`; the first Add after a retry not blocked). Without the U pages: 40 of 50.
- Each account and cart state reached was captured at 320/390/768/1280/1440 in light, dark and system, plus 200% text at 320/390/1280. Private gallery: `f4-u-gallery-dfa9f18` in the handoffs folder.
- At 200% text the large headings scroll sideways: the recovery screen 109 px at 320 and 39 px at 390, the account summary 24 px at 320. The existing "Cart unavailable" (104/34 px) and account summary (24 px) do the same without this change. The heading styles are in `store.module.css`, outside this scope.
- Not captured after the change: the retrieved-cart notice on the cart page and the checkout redirect (offline tests only). Keyboard and contrast were not audited.
- Xyrel's screenshot approval is still needed.

## Open for screenshot review

The signed-in panel keeps its existing title and heading ("Your cart summary", "Items in this cart") above the none and unavailable messages. Changing them needs `entry-panel.tsx`, which is outside this scope.

## Rollback

Revert this commit; no data or schema changes.

## Enlarged-text correction (after `2059aac`)

- Real frames showed two causes: "temporarily" wider than the recovery screen (109/39 px at 320/390), and the cart line amount running past the summary card (24 px at 320).
- Cart page messages opt in to `.cartRecovery`: the heading may break inside the page, with hyphenation only when text is large for the width. No generic store selector changed.
- Account: the line amount wraps under the item, the card padding shrinks only at 320 px with large text, and the old `13vw` heading cap is removed (same size at 100% from 320 px up).
- Checked so far: static render of the real pages and stylesheets (no overflow at 320/390, 100/200%) and focused tests 33 of 33. 
- Stack run (`dc3f304` + `52bf310`): journey 55 of 55; no sideways overflow in 216 width/theme/200% frames or the no-script frames (before: 109/39 px recovery, 24 px summary); every keyboard stop in the page content showed a focus outline; recovery link works with script off; retrieved notice captured and checkout landing checked by the journey. Gallery: `f4-u-gallery-52bf310`.
- Left for screenshot review: at 320 px with 200% text, long heading words break mid-word without a hyphen in this Chromium and the subtotal splits before its cents. Contrast not audited.
