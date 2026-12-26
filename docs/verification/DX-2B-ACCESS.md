# DX-2b · Merchant and shopper sign-in in palette B

Lane DX-S (Sonnet), branch `feat/dx-2-access`, from main `180a934`. Code head `d750385`; this record is the commit after it and changes only documents.

**This PR changes how pages look. It needs Xyrel's approval of the screenshots before it merges.** Folders in `.git/merqloom-handoffs/`:
- `dx-2-shots-after-8a3392e884c5` (after, `d750385`): `/start`, `/start/merchant`, `/start/supplier`, `/sign-in`, `/sign-in?mode=create` and `/store/account`, 5 widths × light, dark, system, plus 200% text at 320, 390 and 768. Before: `dx-2-shots-before-1ec23795142f` (main `180a934`, the same phase).
- `dx-a-shots-after-bad7b1acffed` (after, `d750385`) and `dx-a-shots-before-d7c0cbbc2a3f` (before, `180a934`): the DX-A runner's shopper and merchant sign-in pages and the account menu, signed out and signed in, at every width and theme, and the merchant journeys.

## What changed

| Path | Change |
| --- | --- |
| `app/(merchant)/sign-in/page.tsx`, `return-path.ts` → `app/(access)/sign-in/` | **Moved** (git renames). `/sign-in` is the same URL. |
| `app/(access)/layout.tsx` | **New.** Wraps the sign-in in the D1 site frame (`SiteFrame`, kind `site`). The merchant console keeps its own layout for the pages behind it. |
| six importers of `return-path` (`(merchant)/actions.ts`, `onboarding/page.tsx`, `presentation`, `publish`, `quote`, `(preview)/onboarding/preview/page.tsx`) | Import path only. |
| `app/(merchant)/entry.module.css` | **New.** The entry styles, split out of `merchant.module.css`, in palette B role names. The title is in a band under the site header, the form on a card. The page font is named on the `h1`, because `globals.css` sets Georgia on every `h1`. |
| `app/(merchant)/merchant.module.css` | Loses the entry rules only. The console's generic button rules (disabled, press feedback) stay. |
| `app/(merchant)/entry-switch.tsx`, `access-form.tsx` | Markup wrapper (band, wrap, card) and the stylesheet import. Return paths, providers-only-when-configured and actions are untouched. |
| `app/store/account/account.module.css`, `entry-panel.tsx`, `page.tsx` | Role names; the page says "Shopper account" (was "Buyer account", also in the tab title); the two columns stack at large text and the heading is capped by the viewport. |
| `app/components/account-menu.module.css`, `account-menu-panel.tsx` | The trigger is ink like Cart, accent only on hover and while open. The panel opens rightward from its trigger (it ran off the left edge at 200% text). A signed-in merchant sees a "Shopper account" label above the shopper links. Every state offers "Become a supplier" → `/start/supplier`. Role names. |
| `app/start/start.module.css`, `platform.module.css`, `components/site.module.css` | `/start` and landing `h1` and the site `h2` take `min(var(--step-4), 13vw)` and `min(var(--step-3), 11vw)`, so a rem minimum doubled by 200% text is never wider than one word. At 100% text nothing changes from 320px up. |
| `scripts/dx-2b-access.test.mjs` | New, 9 cases. |
| `scripts/dx-2-browser.js`, `dx-2-runner.mjs` | New `access` phase; `DX2_PHASES=access` runs only the named phases. |

Not in this PR: `start/supplier/page.tsx` (the Co-Engineer's DX-P lines), merchant console screens, preview, help, Admin extensions (D3).

## Fixes for two reds on main

Both were red on `180a934` and are fixed here (Opus accepted both):
1. `merchant-publication-read.test.mjs`, "Store renders one introduction before the catalog": passed at `3fd0ea9`, failed at `180a934`. My D2a store page imports the shared notice, and the spec had no stub for it. One stub line.
2. `merchant-google-panel.test.mjs`, "no internal link still points to /start": the landing page links to the public `/start` page (D1, approved). `page.tsx` is removed from that guard's list; the four merchant files stay.

Neither file runs in CI today (logged by Opus).

## Red first

`node --test scripts/dx-2b-access.test.mjs` before any change: **0 of 9 passing**, for the right reasons (no `(access)` group, no entry module, old tokens in the account and menu styles, no supplier link or label). One more assertion (the title names the page font) was added after the first screenshots showed Georgia, failed, then passed.

Browser red baseline, the `access` phase against `180a934`: **19 headings broken inside a word** at 200% text (`/start`, `/start/merchant`, `/start/supplier`, `/sign-in`, `/store/account`, at 320, 390 and 768). At `d750385`: none, and no page scrolls sideways at 200% text (18 of 18 fit).

## Checks actually run

Offline, `--network none`, pinned Node 22.23.4, at `d750385`:

| Spec | Result |
| --- | --- |
| `dx-2b-access`, `dx-2-store`, `dx-1-landing`, `dx-a-accounts`, `dx-o-orders` | 9, 11, 22, 17, 21 pass |
| `merchant-google-panel`, `merchant-presentation-read`, `merchant-quote-panel`, `merchant-quote-read`, `merchant-publication-read` | 28, 7, 25, 8, 14 pass |
| `merchant-publish-panel`, `merchant-product-boundary`, `merchant-product-guide`, `mq401-1-fixes`, `c6-journeys-api` | 19, 1, 8, 35, 35 pass |
| storefront typecheck / lint | exit 0 / 0 errors, 1 warning already in `appearance.tsx` |

Disposable stack (`c5-heavy.lock` taken by each runner, only commits, no published ports, cleanup verified each time):

| Run | Head | Result |
| --- | --- | --- |
| `DX2_PHASES=access node scripts/dx-2-runner.mjs --before 180a934` | spec `246d02c` | observations recorded (19 findings on the old build) |
| `node scripts/dx-a-runner.mjs --before 180a934` | `246d02c` | observations recorded |
| `node scripts/dx-2-runner.mjs` | `246d02c` | **failed**, 7 findings: the account heading broke words at 320, 390 and 768 at 200% text |
| `node scripts/dx-a-runner.mjs` | `246d02c` | **failed**: the menu panel ran off the left edge at 1280px with 200% text |
| the same two | `5cb3990` | PASS, PASS (after the stacking and anchoring fixes) |
| the same two, final | `d750385` | **PASS, exit 0 and PASS, exit 0.** Shots `dx-2-shots-after-8a3392e884c5` and `dx-a-shots-after-bad7b1acffed` |

The dx-2 run covers: 15 contexts × 6 pages for overflow, contrast (painted-backdrop method) and banned wording; and the store and checks phases again (guest order, 200% text, switch against OS, keyboard, no script). The DX-A run covers the shopper and merchant sign-in journeys and return paths, the menu at every width and theme (on screen, contrast, 44px targets), and the merchant flows.

## Limits

- Test data is fictional and in disposable containers only. The plain dx-2 profile has no merchant or buyer provider, so `/sign-in` there shows the "temporarily unavailable" alert; the real sign-in states are photographed by the DX-A run.
- Not run by me: `public-copy.test.mjs`, the full C6 run, the guarded browser specs, and the mq401 groups. The mq401 header rows for `/start` are already on main.
- `scripts/merchant-google-runner.mjs` lists the old `(merchant)/sign-in/page.tsx` path in a path reservation that already names files that no longer exist; left alone on purpose.
- The Account link was teal on main since #171; it is ink now (Xyrel's decision).

## Specs edited (text and paths for the moves, unless noted)

`dx-a-accounts.test.mjs` (paths; `Become a supplier` in the two exact link lists), `merchant-google-panel.test.mjs` (reads `entry.module.css`, `.entry` selectors, `--line`, `min(clamp(` on the title; the `/start` guard above), `merchant-presentation-read.test.mjs` and `mq401-1-fixes.test.mjs` (paths), `merchant-publication-read.test.mjs` (the stub above).

## Rollback

Revert the PR. No migration, data or dependency change. `/sign-in` keeps its URL either way.
