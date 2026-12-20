# C2-U1 · merchant readiness checklist UI · 20 December 2026

Base `dab09fce85eda7da0021503918cf9e171ef070c2`. Contract: [C2-SETUP](../handoffs/C2-SETUP.md) and its 22 examples.
The panel is isolated. No route renders it yet: C2-I owns page wiring, session handling, error mapping and the validated Admin origin.

## Interface for C2-I

- `parseSetupView(value: unknown)` returns the body of a valid 200 response, or null for anything else. Error bodies (401, 503) return null; map status codes before calling it.
- `<SetupPanel view={assigned} adminOrigin={validatedOriginOrNull} />` renders inside the existing activation panel. Render waiting, unavailable, expired and retry states outside it.
- Links are `/onboarding?edit=1`, `/app/products` and `/app/inventory`. Refresh is a GET form to `/onboarding`. The panel writes nothing. `/app/settings/locations` is not linked, because delivery and channel checks belong to the operator.

## Checks run

In a disposable `merqloom-buyer-dependencies:local` container with no network:

| Command | Result |
| --- | --- |
| `node --test scripts/merchant-setup-panel.test.mjs` before implementation | failed: modules absent |
| same, after | 5 of 5 pass |
| same, with the count-limit regression added after review, before the fix | 5 of 6, the new test fails |
| same, after the fix, with `eslint` and `tsc` repeated | 6 of 6 pass |
| same, with the published-product `DRAFT_ONLY` case added after Opus's review, before the fix | 6 of 7, the new test fails |
| same, after the fix, with `eslint` and `tsc` repeated | 7 of 7 pass |
| `eslint "src/app/(merchant)/onboarding"` | pass |
| `tsc --noEmit` (storefront) | pass |
| `next build` with the temporary harness, then `playwright-cli run-code --filename=scripts/merchant-setup-browser.js` (Chromium) | 18 assigned bodies pass |

The browser check covers light and dark system settings at 320, 390, 768, 1280 and 1440 (no horizontal overflow), text contrast of 4.5:1 or better, controls at least 44px high, 200% root text size in the panel, keyboard order with visible focus and Enter on the disclosure, reduced motion, a missing Admin origin, and JavaScript disabled.

Astra's review found that totals above the contract bounds decoded. The decoder now rejects `drafts + published > 200` and `eligibleVariants > 1000`. The build and browser runs predate this decoder-only change; the contract examples they render are unaffected.

Opus's review found that the decoder refused `DRAFT_ONLY` when a published product had no published variant, which the contract allows. It is now accepted for any published count, and `PRICE_MISSING_USD` still requires a published product. Astra then approved new `DRAFT_ONLY` copy (release `20261220T1053Z-C2-RESUME`) that assumes no saved draft: “There are no published variants to check for a USD price. Publishing a product can make it visible to buyers.” The matching contract wording is Astra's change on #84.

For that copy, both the draft-only example and a published product without variants are tested: 2 of 8 tests failed before the change and 8 of 8 pass after it, with `eslint`, `tsc`, `next build` and the browser check (18 bodies) repeated.

## Harness and evidence

The harness was a single route copied into the container only, `src/app/(merchant)/c2-harness/page.tsx`, with the contract JSON beside it. It parses `?case=` with the decoder and renders the panel inside the existing `.activation` and `.panel` classes; `&admin=none` passes a null origin. It is not tracked.

All data is synthetic (the contract examples, "Northlight Studio", `admin.example.test`), so the screenshots need no redaction. They and the harness source are kept locally in `.git/merqloom-handoffs/c2u1-evidence/`.

## Limitations

- At 200% text on 320 and 390 wide screens the existing merchant header (brand and appearance control) overflows horizontally. The same happens on `/sign-in` without this change. It is outside this reservation.
- At that size the large page heading breaks inside a word. That heading belongs to the page, not the panel.
- "Light, dark and system" was checked through the system colour scheme. The stored appearance choice is existing behaviour and was not exercised.
- No real API, activation session or Admin destination was exercised. The combined rehearsal with C2-S1 is still required.

## Rollback

Delete the six files of this change. Nothing imports them.
