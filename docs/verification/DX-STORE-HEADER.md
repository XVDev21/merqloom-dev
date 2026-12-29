# DX-HEADER · full-width store header (store pages only)

Base: local integration 4902ab662374dc72ec51dc2fde449b4a522e8353 (main 7d4ca72 plus DX-LIGHT candidates).

## What changed
- `store/layout.tsx`: the header holds a utility band and the store row. The store navigation itself is unchanged.
- `store/store-utilities.tsx` + `.module.css`: Help Center (/help) and Support and returns (/store/support). Notifications,
  Facebook and Instagram are plain text marked "Coming soon": no link, button, address, badge or data.
- `store/store.module.css` (header and hero selectors only): the header spans the screen, with a divider and the shared soft
  shadow; its rows use the page's content rail; the browser's 8px body margin is removed on store pages; the first catalog
  section gets 20px of air on a phone and 28–32px above 650px wide.
- `components/action-icon.tsx`: bell, facebook, instagram (original line drawings).

## Checked (offline, networkless image; node 22.23.4)
- scripts/dx-store-header.test.mjs: red 6/6 before the code, green 6/6 after.
- tsc 0; eslint 0 errors (1 earlier warning).
- With the expectation patch below: dx-light suites 68/68; dx-2-store, dx-a-accounts, c6-journeys-api 67/67.
- Storefront suites: 18 failures, the same 15 as untouched main plus 3 merchant style rules that the base already broke and
  that e3a89ab (not in this base) fixes.

## Awaiting approval (not committed)
dx-header-u/header-test-expectations.patch, sha256 2b2016461eb4d99399aae3aa405aab81f502d395525d6aaa2e0bc0612c89d856: the icon list
gains store/store-utilities.tsx, and the header's shadow level becomes elevation-1 (soft) instead of the section edge.
Without it those two tests fail.

## Not checked
Nothing was rendered in a browser: edges, band wrapping at 320px and 200% text, the three themes, forced colours, the menus
and the hero gap on screen are all still to be seen. Owner visual approval is required before any merge.

Roll back: revert the single commit.
